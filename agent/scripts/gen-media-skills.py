#!/usr/bin/env python3
"""Regenerates the media skills and the shipped model list from MIND's live media catalog.

  curl -s -H "X-API-Key: $MIND_API_KEY" https://m-i-n-d.ai/developer/v1/media/models > /tmp/media-models.json
  python3 agent/scripts/gen-media-skills.py /tmp/media-models.json

Writes agent/skills/media-<id>/SKILL.md for every public model id (inputs, limits and the "from" price come from the catalog;
everything else is the hand-written table T below) and agent/src/tools/media-catalog.ts (the fallback list).
A model in the catalog with no entry in T stops the script: write its entry first. Never put a hosting vendor's name in T
(test/tools/media.test.ts fails on one). Standard library only.

T was checked on 2026-12-04 against each model's upstream API reference and its maker's own prompting guide (plus
practitioner guides with real examples). Keep it that way: when a model changes, re-read its docs before editing its entry.
Each rendered body must stay under MAX_BODY so one model skill fits a turn next to media-studio (SKILLS_TURN_BUDGET)."""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
AGENT = os.path.dirname(HERE)
raw = json.load(open(sys.argv[1]))
CAT = raw["models"] if isinstance(raw, dict) else raw
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(AGENT, "skills")
CATALOG_TS = os.path.join(AGENT, "src", "tools", "media-catalog.ts")
BY = {m["id"]: m for m in CAT}
MAX_BODY = 6_500

# id -> (trigger regex, best-at bullets, prompting tips, sample prompts)
# id -> trigger regex and the hand-written sections of its skill (see SECTIONS below for the headings).
T = {
"veo-3.1": {
  "trigger": r"\bveo(?: ?3(?:\.1)?)?(?![\d.]| ?3| ?fast)",
  "best": [
    "Photoreal, cinematic hero shots: believable skin, fabric, light falloff and lens behavior; the top Veo tier.",
    "Native sound made in the same pass: dialogue with lip sync (several speakers), timed sound effects, ambience and score.",
    "Following a dense shot description closely: framing, lens, camera move, lighting, period and film look.",
    "Animating a still (start_photo) or bridging two stills (start_photo + end_photo): transitions, reveals, morphs, arc shots.",
    "Several timed beats or cuts inside one 8 s clip with timestamp prompting.",
  ],
  "weak": [
    "No reference images here: it takes only frames. To hold a character or product from photos, use Veo 3.1 Fast (references) or animate an approved still with start_photo.",
    "Short clips only (4, 6 or 8 s) and only 16:9 or 9:16: no square or 4:5.",
    "Expensive per try: a flat price per clip, so iterate on Veo 3.1 Fast and spend here only on the approved final.",
    "May burn the spoken line in as captions unless told not to; small on-screen text is unreliable.",
    "Sound is always on; it may be muted on sensitive scenes (for example with children).",
  ],
  "prompt": [
    "Google's formula, in this order: cinematography (shot, lens, move) + subject + action + context (place, time, weather) + style and ambiance (light, mood, film stock). One rich paragraph, about 60-150 words.",
    "Use real film language: wide, medium, close-up, extreme close-up, over-the-shoulder, POV, low angle; dolly, tracking, crane, aerial, arc, whip pan, slow push in; shallow depth of field, 85mm, wide-angle, rack focus.",
    "Audio in separate sentences after the visuals. Dialogue: name the speaker and quote the line: The detective says in a weary voice: \"You had to walk into mine.\" About 15-20 words fit 8 s. Effects: \"SFX: thunder cracks in the distance.\" Bed: \"Ambient noise: low hum of a ship's bridge.\"",
    "Timestamp prompting for several beats in one clip, one line each: [00:00-00:02] shot + action, [00:02-00:04] ..., ending at the clip length. Repeat the character description in each line.",
    "There is no negative_prompt here. Describe the wanted state instead of negating (\"an empty desert road, no buildings or signs\"). For captions add \"No subtitles, no on-screen text.\"",
    "start_photo: the image fixes look, subject and framing; describe only what moves, the camera and the sound. With end_photo too, describe the path between them (\"a smooth 180-degree arc from the front of the singer to behind her\").",
    "Pick aspect_ratio explicitly. \"auto\" center-crops to whichever of 16:9 or 9:16 the start image is closer to.",
  ],
  "recipes": [
    "Final hero shot: duration 8, resolution 1080p, aspect_ratio 16:9. 1080p costs only cents more than 720p (about $1.43 vs $1.40), so default finals to 1080p.",
    "Duration does not change the price (flat per clip): use 8 unless the edit needs a 4 or 6 s beat.",
    "Reels, TikTok, Shorts: aspect_ratio 9:16 (native vertical, no reframing), 1080p, 8 s with the hook in the first 2 s.",
    "4k (about $2.07) only when the user asks for it or it goes to a big screen.",
    "Draft the same prompt on Veo 3.1 Fast (about $0.34 at 720p) and switch model to veo-3.1 only once the user approves. Over $1: ask first, as the tool requires.",
  ],
  "samples": [
    "Medium shot, a tired office worker rubs his temples in front of a bulky 1980s computer in a cluttered office late at night. Harsh fluorescent overheads and the green glow of a monochrome monitor. Shot like 1980s color film, slightly grainy. Ambient noise: buzzing tube lights, a distant photocopier. No subtitles.",
    "Crane shot starting low on a lone hiker, rising high above to reveal she stands at the edge of a vast mist-filled canyon at sunrise. Epic, awe-struck, soft morning light. SFX: wind gusts. A slow orchestral swell.",
    "(start_photo = singer on stage, end_photo = view from behind her toward the crowd) The camera makes one smooth 180-degree arc around the singer, ending on the view from behind her. She sings: \"I can see a million stars.\" Crowd roar rises.",
    "[00:00-00:03] Medium shot from behind an explorer in a leather satchel pushing aside a jungle vine. [00:03-00:05] Reverse shot of her freckled face, awed. SFX: rustling leaves, bird calls. [00:05-00:08] Wide high-angle crane shot revealing her small in a ruined temple. Gentle orchestral score.",
  ],
  "failures": [
    "Problem: the spoken line appears as subtitles. Fix: end the prompt with \"No subtitles, no on-screen text.\"",
    "Problem: dialogue rushed, cut off or lips out of sync. Fix: shorten to one breath (under about 20 words for 8 s), one speaker per line, name who says it.",
    "Problem: \"no X\" prompts add X. Fix: describe the positive state (\"a clear sky\") rather than \"no clouds\".",
    "Problem: the character drifts or morphs between beats. Fix: restate the key look in every timestamp line, or anchor with start_photo; for photo-locked identity use Veo 3.1 Fast references.",
    "Problem: unwanted music. Fix: write the bed you want (\"only ambient street noise, no music\").",
  ],
  "siblings": [
    "Pick Veo 3.1 Fast instead for drafts, social volume, or a character/product held from up to 3 reference photos.",
    "Pick Seedance 2.5 instead for clips longer than 8 s, multi-shot stories, or square and 21:9 output.",
    "Pick Kling 4.0 instead when a product must stay close to many reference photos, up to 30 s.",
    "Pick Gemini Omni Flash 1.2 instead to change an existing clip rather than make a new one.",
  ],
},
"veo-3.1-fast": {
  "trigger": r"\bveo ?3(?:\.1)? ?fast\b",
  "best": [
    "Veo look and native sound (dialogue with lip sync, effects, ambience) at about a quarter of Veo 3.1's price: drafts, social clips, many variations.",
    "Reference-to-video: 1-3 reference_photos hold a character, product or setting in a new scene. Full Veo 3.1 here cannot.",
    "Animating a still or bridging two stills (start_photo, end_photo).",
    "Native 9:16 vertical for Reels, TikTok and Shorts.",
  ],
  "weak": [
    "Slightly less detail and polish than Veo 3.1 in complex scenes; use Veo 3.1 for the hero final.",
    "References only at duration 8 and as reference_photos; references and frames cannot be mixed in one job.",
    "Short clips (4, 6, 8 s), only 16:9 or 9:16.",
    "Small on-screen text and logos are unreliable; add exact type in an edit afterward.",
  ],
  "prompt": [
    "Same grammar as Veo 3.1: shot and lens, subject, action, setting, light and style, then audio sentences. Write it so the same prompt can go to veo-3.1 for the final.",
    "With reference_photos, name each by role and order: \"Using the woman from the first image, the jacket from the second and the cafe from the third, a medium shot of her...\". Then spend the words on action and camera, not on re-describing looks.",
    "Pass references as reference_photos (or reference_image_urls), never start_photo: two images as start/end go in as frames, not references.",
    "Dialogue: speaker + quoted line: She says: \"Order's up!\" Keep it to one breath. Effects as \"SFX: ...\", background as \"Ambient noise: ...\".",
    "Several beats in one clip: timestamp lines [00:00-00:02] ... [00:06-00:08], restating the subject each time.",
    "No negative_prompt: describe what you want, and add \"No subtitles, no on-screen text.\" when people speak.",
    "With a start_photo, describe only motion, camera and sound; the image sets the look.",
  ],
  "recipes": [
    "Draft: model veo-3.1-fast, resolution 720p, duration 8, aspect_ratio 9:16 or 16:9. About $0.34; 1080p is about $0.36, so use 1080p for anything that ships.",
    "Price is flat per clip: 4 or 6 s saves nothing. Use 8 unless the edit needs a shorter beat.",
    "Character or product in a new scene: reference_photos [p1, p2, p3] (1-3), duration 8, aspect_ratio 9:16 or 16:9 (not auto).",
    "UGC-style ad: 9:16, 1080p, 8 s, handheld phone look, one spoken line to camera.",
    "4k costs about $1.01 here: skip it unless asked. Make the approved final on Veo 3.1 (about $1.43 at 1080p) only when the user wants more polish.",
  ],
  "samples": [
    "Medium shot in a busy restaurant kitchen: a chef flips a pan of vegetables, flames leap, he grins at the camera and says: \"Order up!\" Warm tungsten light, steam. SFX: sizzling, clattering pans. No subtitles.",
    "(reference_photos = [character, jacket, cafe]; duration 8) Using the woman from the first image wearing the jacket from the second, inside the cafe from the third: she pushes the door open, shakes rain off and smiles at the barista. Slow dolly in. Ambient noise: rain, espresso machine.",
    "(reference_photos = [presenter, bottle]; duration 8; aspect 9:16) Handheld selfie-style video: the presenter from the first image holds the bottle from the second next to her face and says: \"Three weeks in, my hair has never felt this soft.\" Bright bathroom light. No subtitles.",
    "(start_photo = mascot illustration) The mascot waves hello, then runs toward the camera across a sunny beach. Bright 3D animation look. SFX: waves, a cheerful whistle.",
  ],
  "failures": [
    "Problem: refused with references at 4 or 6 s. Fix: duration 8 is the only length for references.",
    "Problem: two photos were used as first and last frame instead of references. Fix: pass them in reference_photos, not start_photo/end_photo.",
    "Problem: refs ignored or blended (two people merge). Fix: name each reference by order and role, give each a distinct action, keep to 2-3 refs.",
    "Problem: captions appear with dialogue. Fix: add \"No subtitles, no on-screen text.\"",
    "Problem: label or logo garbled. Fix: frame the product larger, keep text out of motion, or fix the text in a still edit first.",
  ],
  "siblings": [
    "Pick Veo 3.1 instead for the final hero shot when detail matters and the user accepts about $1.40 a clip.",
    "Pick Seedance 2.5 instead for more than 3 references, audio references, or clips longer than 8 s.",
    "Pick Kling 4.0 instead when a product must stay close to up to 10 reference photos.",
    "Pick Gemini Omni Flash 1.2 instead for up to 6 references with 3-15 s length at a per-second price.",
  ],
},
"seedance-2.5": {
  "trigger": r"\bseedance\b(?! ?2(?:\.5)? ?flash)",
  "best": [
    "Directed clips up to 30 s in one pass: shot lists or per-second timelines with cuts that keep the same people, wardrobe and set.",
    "Many references at once (30 images, 10 videos, 10 audio): faces, products, places, a move to copy, a voice or music.",
    "Keyframes: several stills used in order as the beats of one clip.",
    "Native sound (on by default): lip-synced dialogue in 10+ languages, effects, ambience; live-action realism up to 4k.",
  ],
  "weak": [
    "Price: about $0.35/s at 720p, $0.88/s at 1080p, $1.41/s at 4k; a 5 s 720p clip is about $1.76, so confirm first.",
    "Editing a clip (replace, remove, recolor) is not reachable: it needs an automatic duration the tool cannot send.",
    "On-screen text gets misspelled, and it sometimes adds subtitles or background music you did not ask for.",
    "1080p and 4k are 10-bit (4k HEVC): some browsers will not play them.",
    "Reference clips must be 480p/720p, 2-30 s each, 30 s total: its own 1080p/4k clips cannot go back in.",
  ],
  "prompt": [
    "Order: one-line summary (subject, place, event, style, camera), then the plot as \"Shot 1 / Shot 2\" or timestamps (\"0-3s: ... 3-7s: ...\", whole seconds, no gaps), then constants (look, light, sound). A few hundred words is plenty.",
    "Cite references by number in upload order: Image N = the Nth of reference_photos, Video N = source_videos then video_urls, Audio N = audio_urls. The tool adds no tags, so always write them: \"the chef in Image 1\", \"the voice from Audio 1\".",
    "Give each reference a job: \"Image 2 is the kitchen\", \"copy only the orbit move of Video 1\". Never rely on a name written inside an image.",
    "start_photo / end_photo lock the frame and the shape (keep aspect_ratio auto) and cannot be mixed with videos or audio. For both, pass the still in reference_photos and write \"Image 1 is the first frame\".",
    "Keyframes: pass the stills in order as reference_photos and open with \"Use Images 1 to 5 in order as keyframes.\"",
    "Camera terms work as written: push in, pull out, pan, track, orbit, handheld, crane, FPV, dolly zoom, one-shot. Camera in one clause, subject action in another.",
    "Dialogue: Name says: \"line.\" For a different delivery per line: Name's line (whispering): \"line.\" Do not repeat dialogue words elsewhere in the prompt (that invites subtitles).",
    "Negatives as plain sentences at the end: \"No subtitles.\" \"No BGM, only ambient and action sounds.\" There is no negative_prompt or seed.",
  ],
  "recipes": [
    "Draft on Seedance 2.5 Flash, 480p, 5 s (about $0.52). Final: 720p for social (about $1.76 per 5 s), 1080p for client work, 4k only when asked.",
    "Reels, TikTok, Shorts: aspect_ratio 9:16. YouTube: 16:9. Feed: 1:1 or 3:4. With start_photo keep auto: the photo sets the shape.",
    "Story ad: 12-15 s, 3-5 timed shots, people and product as reference_photos (one subject per image).",
    "Voice or song: audio_urls (2-30 s each, 30 s total; mp3, wav, aac, ogg), \"Image 1 speaks the words of Audio 1\". Audio alone works too.",
    "Extend a 720p clip: source_videos [job id], aspect_ratio auto, duration = new seconds, \"Extend Video 1 by 6 seconds: ...\". Input seconds are billed too.",
  ],
  "samples": [
    "Nature documentary, soft afternoon light. A chubby panda cub on a mossy forest slope. 0-3s: it rolls slowly downhill, bending the grass. 3-7s: it stops on its belly, turns its face to camera and hums. Low handheld follow, shallow depth of field. Natural sound only: wind, grass. No BGM.",
    "(reference_photos [p1 founder, p2 bottle, p3 kitchen]; 9:16; 12 s) The woman in Image 1 is Mia. Image 2 is the hot sauce bottle. Image 3 is the kitchen. Shot 1 (0-4s, wide, slow push in): Mia shakes the bottle over a sizzling pan. Shot 2 (4-8s, close-up): sauce drips in slow motion, steam rising. Shot 3 (8-12s, medium): she tastes it and grins. Mia says: \"Told you.\" No subtitles.",
    "(reference_photos [p1..p5 storyboard frames]; 16:9; 10 s) Use Images 1 to 5 in order as keyframes. A paper boat drifts down a rain gutter into a drain and out onto a sunlit canal. Tracking camera at water level, watercolor animation. Sound: rain, trickling water.",
    "(reference_photos [p1 dancer]; source_videos [mj_ 720p clip]) The dancer in Image 1 performs the moves and camera path of Video 1 on a neon rooftop at night, keeping her face and outfit. Music from Video 1 only.",
  ],
  "failures": [
    "Problem: faces or voices swap. Fix: order references by first appearance and bind each: \"Images 1-2 are Leo, voice Audio 1; Image 3 is Ana\".",
    "Problem: subtitles appear. Fix: \"No subtitles.\", the Name's line format, reference clips without captions.",
    "Problem: music despite \"no BGM\". Fix: list the banned terms (music, score, melody, instrumental, synth, pad) at the start and the end, or audio false.",
    "Problem: misspelled on-screen words. Fix: have the letters appear one by one in sequence, or pass the text as an image reference.",
    "Problem: glowing eyes. Fix: milder emotion words (\"amazed\", not \"fanatical\") and \"normal human eyes\".",
    "Problem: fingerprint-like texture in foliage. Fix: shrink reference images to the output resolution.",
  ],
  "siblings": [
    "Pick Seedance 2.5 Flash instead for drafts and 480p/720p finals: same prompt, about a third cheaper.",
    "Pick Veo 3.1 instead for a single 8 s photoreal hero shot with dialogue and no references.",
    "Pick Kling 4.0 instead when one product or character must stay close to its reference photos.",
    "Pick Gemini Omni Flash 1.2 instead to edit a clip; Wan 3.0 for cheap long 1080p takes.",
  ],
},
"seedance-2.5-flash": {
  "trigger": r"\bseedance ?2?(?:\.5)? ?flash\b",
  "best": [
    "Same Seedance 2.5 prompting, references and native sound, about a third cheaper: $0.10/s at 480p, $0.23/s at 720p.",
    "Drafting a Seedance 2.5 final: test timing, shot order, reference mapping and dialogue before paying for 1080p or 4k.",
    "Social clips at 720p up to 30 s with multi-shot cuts, timestamps and lip-synced dialogue.",
    "Up to 10 images, 5 videos and 5 audio clips per job; audio-only references (a voice or song with no image) work.",
  ],
  "weak": [
    "480p and 720p only. For 1080p or 4k, re-run the prompt on Seedance 2.5.",
    "start_photo / end_photo jobs must use aspect_ratio auto (the photo sets the shape); a fixed ratio is refused.",
    "Reference audio must be mp3 or wav (2-30 s each, 30 s total); reference clips mp4 or mov, 2-30 s, 30 s total.",
    "Shares the family quirks: misspelled on-screen text, unwanted subtitles or music. Editing a clip is not reachable here.",
  ],
  "prompt": [
    "Write exactly what you would send to Seedance 2.5 so the draft carries over: summary line, then \"Shot N\" or \"0-3s:\" beats, then constants (style, light, sound).",
    "Cite references by upload order, the tool adds no tags: Image N = Nth of reference_photos, Video N = source_videos then video_urls, Audio N = audio_urls.",
    "Say what each reference is for: \"Image 1 is the courier, Image 2 the scooter, copy the camera move of Video 1\".",
    "With start_photo, describe only the motion, camera and sound; the photo carries the look. To mix a first frame with audio or video references, pass the still as a reference photo and write \"Image 1 is the first frame\".",
    "Dialogue as Name says: \"line.\" Close with \"No subtitles.\" and an audio line: \"Sound: rain, scooter hum, no music.\"",
    "With fewer slots, put one subject per image and keep to 1-5 subjects.",
  ],
  "recipes": [
    "First draft: 480p, 5 s, about $0.52. Approved timing: 720p, 8-10 s (about $1.84-$2.30, confirm first).",
    "Reels, TikTok, Shorts: 9:16. YouTube: 16:9. Feed: 1:1 or 3:4. With start_photo: auto.",
    "Animate an approved still: start_photo p1, aspect_ratio auto, 5 s, motion-only prompt.",
    "Voice-driven scene: reference_photos [presenter] + audio_urls [voice, under 30 s], \"Image 1 says the words of Audio 1 to camera\".",
    "Moving to the final: same prompt, references and duration on Seedance 2.5 at 1080p.",
  ],
  "samples": [
    "A paper airplane glides through a sunlit open-plan office. 0-3s: it weaves between desk lamps at desk height, camera tracking alongside. 3-6s: it dips, skims a coffee mug and lands on a laptop keyboard. Bright daylight, shallow depth of field. Sound: soft whoosh, keyboard clack, office murmur, no music.",
    "(start_photo p1 = cafe exterior at dusk; aspect_ratio auto) The string lights flicker on one by one, a barista flips the sign to \"OPEN\", slow push in toward the door. Sound: light street ambience, a small bell.",
    "(reference_photos [p1 courier, p2 scooter]; 9:16; 8 s) Shot 1 (wide): the courier from Image 1 rides the scooter from Image 2 through a rainy night market. Shot 2 (close-up): she stops, lifts her visor and says: \"Right on time.\" Neon reflections, handheld energy. No subtitles.",
  ],
  "failures": [
    "Problem: request refused with start_photo and 9:16. Fix: aspect_ratio auto, or crop the still to 9:16 first.",
    "Problem: the wrong person gets the voice. Fix: number references in order of appearance and bind each voice to an image.",
    "Problem: subtitles or music appear. Fix: \"No subtitles.\" and list banned music terms at the start and end, or audio false.",
    "Problem: a draft looks soft. Fix: expected at 480p; judge motion and timing, not detail, then render the final on Seedance 2.5.",
  ],
  "siblings": [
    "Pick Seedance 2.5 instead for the 1080p/4k final or more than 10 images or 5 clips.",
    "Pick Veo 3.1 Fast instead for an 8 s draft that will end on Veo 3.1.",
    "Pick Grok Imagine Video or Wan 3.0 instead for the cheapest quick motion tests without references.",
  ],
},
"kling-4.0": {
  "trigger": r"\bkling ?4(?:\.0)?\b(?! ?image)",
  "best": [
    "Reference-driven video: up to 10 images and 5 videos steer one job (character, product, outfit, scene, style, camera motion).",
    "Long native takes, 3 to 30 s, with automatic multi-shot cutting and pacing inside one clip.",
    "Native stereo sound: dialogue with lip sync, ambience, effects, music.",
    "Fast action and complex camera moves with steadier faces than Kling 3.0.",
    "On-screen text, logos and multilingual captions that stay legible through camera moves.",
  ],
  "weak": [
    "No true start or end frame here: images are references, so the opening frame is close but not pixel-exact. For exact frames use Kling 3.0.",
    "Expensive: about $0.16/s at 720p, $0.24/s at 1080p, $0.55/s at 4k; a reference video raises the rate. A 10 s 1080p clip is about $2.40.",
    "Sound is always on (no audio switch).",
    "4k is slow and fails rather than falling back to 1080p.",
  ],
  "prompt": [
    "Cite every reference in the prompt as @image_1, @image_2 ... in the order of reference_photos, and @video_1 ... for source_videos/video_urls. Exactly that spelling: lowercase, underscore. @Image1 is not a declared name and the job is rejected. With no tag, MIND appends \"References: @image_1 ...\" and roles are guessed.",
    "Open with asset roles, one job per asset: \"@image_1 is the woman: keep her face, hair and green coat. @image_2 is the kitchen: keep its layout and window light. Use @video_1 only for camera path and pacing.\" Then the action.",
    "Order after the roles: overall look (scene, style, light), then the events in time order (use beats like \"0-3s: ... 3-7s: ...\" for long clips), then a separate Audio line.",
    "It cuts shots on its own. Want one take: \"one continuous shot, no cuts\". Want cuts: \"Shot 1 (wide): ... Shot 2 (close-up): ...\".",
    "Dialogue in quotes, in the language you want spoken, with who says it and how: The old man (gravelly, slow) says: \"Not today.\" Add: \"Only one person speaks at a time.\"",
    "Concrete beats vague: \"hard side light, background two stops darker\", not \"premium cinematic\". Say what should happen; the only negatives worth adding are \"no subtitles\" and \"no background music\".",
    "No @ signs except asset tags: an email address or handle in the prompt is read as a missing asset. A tag must not run into letters: write \"@image_1's\" or \"@image_1 coat\", never \"@image_1s\".",
  ],
  "recipes": [
    "Draft: 720p, 5 s (about $0.80). Final: 1080p, 8-10 s (about $1.90-2.40). 4k only when asked.",
    "Always set aspect_ratio when you pass references; left out, it follows the references. 9:16 for Reels/TikTok/Shorts, 16:9 for YouTube, 1:1 feed, 21:9 banner.",
    "Product ad: 2-4 clean product photos (front, side, detail), one @image tag each, 8 s, 1080p.",
    "Copy a camera move: an earlier clip (source_videos) or a 3-30 s link as @video_1 \"only for camera path and timing\"; clips together stay under 30 s.",
  ],
  "samples": [
    "(reference_photos = sneaker front, side, sole; duration 8; aspect_ratio 9:16) @image_1, @image_2 and @image_3 show the same running shoe: keep its shape, colors and logo exactly. One continuous shot: the shoe rests on wet black asphalt at night, a slow orbit circles it while rain beads on the upper and a passing car's headlights sweep across it. Audio: rain, low synth pulse.",
    "(reference_photos = chef portrait, kitchen; duration 10) @image_1 is the chef: keep her face, grey hair and white jacket. @image_2 is the kitchen: keep its layout. 0-4s: wide, she plates a dish under the pass lamp. 4-7s: close-up on her hands placing a herb. 7-10s: she looks up and says, warmly: \"Service.\" Audio: pans sizzling, kitchen chatter. No subtitles.",
    "(no references; duration 15; aspect_ratio 16:9) Shot 1 (wide, dusk): two old friends spot each other across a rainy train platform. Shot 2 (medium, handheld): they hug, laughing. Shot 3 (close-up): the taller man says, voice cracking: \"You haven't changed a bit.\" Warm film look, soft grain. Audio: train announcements, rain on the roof.",
    "(source_videos = earlier drone clip; reference_photos = cabin photo) Use @video_1 only for camera path, speed and framing. @image_1 is the cabin: keep its timber walls and red door. The camera rises over a snowy pine forest and glides down to the cabin at blue hour, smoke from the chimney. Audio: wind, distant birds, no background music.",
  ],
  "failures": [
    "Problem: \"parameter error\" right away. Fix: an @ tag that has no asset (@Image1, @image_3 with two photos, an email). Use @image_N/@video_N matching the order you passed.",
    "Problem: details from the wrong reference. Fix: one role per asset; say what to take from each and what to ignore.",
    "Problem: face or product drifts. Fix: a keep line for face, wardrobe and proportions; shorter clip; fewer, cleaner references.",
    "Problem: opening does not match the photo. Fix: references are not frames; use Kling 3.0 with start_photo, or trim the first second.",
    "Problem: unwanted cuts or subtitles. Fix: \"one continuous shot, no cuts, no subtitles\".",
  ],
  "siblings": [
    "Pick Kling 3.0 instead when the clip must start (and end) on exact stills, or for a cheaper shot with sound off.",
    "Pick Seedance 2.5 instead when the job also needs audio references (music or a voice track to follow); Seedance 2.5 Flash for cheap drafts.",
    "Pick Veo 3.1 instead for a short photoreal hero shot with dialogue when no references are needed.",
    "Pick Gemini Omni Flash 1.2 instead to edit an existing clip by instruction while keeping the rest of it.",
  ],
},
"kling-3.0": {
  "trigger": r"\bkling ?3(?:\.0)?\b",
  "best": [
    "Image-to-video that keeps the look of a still: start_photo as the first frame, optional end_photo as the last.",
    "First-and-last-frame transitions and turntables: it lands on the end frame you give it.",
    "Natural human motion and expressions, 3 to 15 s, up to 4k.",
    "Optional native sound (audio true/false): dialogue with lip sync in Chinese, English, Japanese, Korean and Spanish, plus ambience and effects.",
    "Good value: about $0.08/s at 720p with sound off.",
  ],
  "weak": [
    "Single shot only here: one prompt drives one continuous take; it cannot cut between shots inside a clip.",
    "No reference images or character sheets: only frames. For identity from several photos use Kling 4.0.",
    "Short prompt cap (2,500 characters) and short clips (15 s max).",
    "Aspect ratios are only 16:9, 9:16 and 1:1; with a start frame the output follows the frame's shape.",
  ],
  "prompt": [
    "With start_photo, describe only what moves and how the camera moves; the image already fixes subject, setting and style. Repeating the look can fight the frame.",
    "With start_photo and end_photo, describe the path between them: \"the camera orbits from the side to the front while she turns and smiles\". The two stills should share lighting and framing.",
    "Without images, write one paragraph: subject and action, setting, camera, light and style, then sound. Natural prose, not tag lists.",
    "Give actions in order with time cues for longer clips: \"she sets the cup down, then looks up; at the end the camera holds on her face\".",
    "Name camera moves plainly: slow dolly in, pan left, orbit, tracking shot, pull back, handheld, static. One main move per clip.",
    "Dialogue (audio true): Name (delivery): \"line.\" e.g. Mom (softly, surprised): \"I didn't expect that.\" Name each speaker so the right mouth moves; language and accent go in the delivery note.",
    "Sound cues go after the visuals: \"Sound: rain on glass, distant thunder.\" Set audio false when the user adds music or voice later.",
    "Text in the start frame (signs, labels) usually survives; keep the move gentle near it.",
  ],
  "recipes": [
    "Draft: 720p, 5 s, audio false (about $0.42). Final: 1080p, 5-10 s, audio true only when sound matters (about $0.85-1.70 for 5-10 s).",
    "Animate an approved still: start_photo = the still, duration 5, aspect_ratio left out (it follows the photo). Make the still in the target shape first (9:16 for Reels/TikTok/Shorts).",
    "Turntable or before/after: start_photo + end_photo, duration 5, audio false, one slow move.",
    "Text-to-video: set aspect_ratio yourself (16:9 YouTube, 9:16 vertical, 1:1 feed); the default is 16:9.",
    "4k costs about $0.42/s with or without sound; use it only for a final the user asked for.",
  ],
  "samples": [
    "(start_photo = portrait at a window; duration 5) The camera slowly circles to the front of her as she lifts her head and smiles warmly at the lens. Curtains stir in a light breeze. Sound off.",
    "(start_photo = closed laptop on a desk, end_photo = same laptop open with a glowing screen; duration 5) The lid opens smoothly as the camera pushes in slightly, light from the screen spreads across the desk.",
    "(audio true; duration 8; aspect_ratio 9:16) Medium shot in a cozy living room at night, a father and his young daughter on the sofa watching a film. She gasps and turns to him. Daughter (whispering, excited): \"Did you see that?\" Father (laughing softly): \"I saw it.\" Static camera, warm lamp light. Sound: film audio muffled in the background.",
    "(duration 10; aspect_ratio 16:9) One continuous take: a cyclist in a yellow rain jacket rides through a narrow cobbled street at dawn, the camera tracks alongside at hip height, puddles splash under the tires, then the street opens onto a harbor and the camera pulls back. Soft overcast light, film look. Sound: tires on wet stone, gulls.",
  ],
  "failures": [
    "Problem: the result drifts from the photo. Fix: cut the descriptions of the subject; describe only motion and camera.",
    "Problem: the end frame is reached by a morph or jump. Fix: make the two stills closer (same light, framing, background) and name the in-between motion.",
    "Problem: wrong person speaks or lips do not match. Fix: name each speaker before the line, one speaker at a time, short lines (about 2-3 words per second).",
    "Problem: wrong shape. Fix: with a start photo, the output follows the photo; crop or regenerate the still in 9:16/16:9/1:1 first.",
    "Problem: limbs warp in fast action. Fix: slower action, one move per clip, 5 s instead of 15.",
  ],
  "siblings": [
    "Pick Kling 4.0 instead when the clip needs cuts, more than 15 s, or identity from several reference photos.",
    "Pick Wan 3.0 instead for longer image-to-video at lower cost.",
    "Pick MiniMax H3 instead for expressive acting from a still.",
    "Pick Veo 3.1 instead for a polished photoreal hero shot with dialogue.",
  ],
},
"wan-3.0": {
  "trigger": r"\bwan ?3(?:\.0)?\b",
  "best": [
    "One continuous pass up to 30 s at 1080p: faces, products and light hold steady for the whole clip.",
    "All-purpose references in one job: up to 10 images, 5 videos and 5 audio clips, each given a role in the prompt (look, motion, camera, voice).",
    "Native sound made with the picture: dialogue with lip sync, effects, ambience, music. Switch it off with audio false.",
    "Timed multi-shot stories in one clip (Shot 1 [0-4s] ...), or one locked continuous take.",
    "Edit or extend an earlier clip: pass it in source_videos and say \"Edit Video 1: ...\" or \"Extend Video 1 ...\".",
    "Low cost per second at 480p for drafts; a seed to repeat a look.",
  ],
  "weak": [
    "Tops out at 1080p and has no 21:9; no 4k.",
    "On-screen spelling and fine sound texture are still uneven: keep text short, or bake it into a start frame.",
    "Crowded scenes drift: more than a few key people or objects per shot loses detail.",
    "Very fast repeated actions (juggling, rapid punches) are not controlled precisely.",
    "Frames and references cannot mix: start_photo/end_photo jobs take no reference_photos, videos or audio.",
  ],
  "prompt": [
    "Order: one-line overview (theme, mood) -> reference roles -> shots with timestamps -> dialogue -> sound and music -> style -> a short \"Avoid:\" list. Skip what you do not need.",
    "Name references by type and order: Image 1, Image 2 (reference_photos order), Video 1 (source_videos / video_urls order), Audio 1 (audio_urls order). Give each a job: \"Image 1 is the woman (appearance only). Video 1 sets the camera move only. Voice timbre follows Audio 1.\"",
    "Multi-shot: \"Shot 1 [0-4s]: ...\" with ranges that run end to end, 2-5 s each; mark \"hard cut\" or \"dissolve\". For no cuts, put \"One continuous shot\" on the first line.",
    "Camera in film terms: push in, pull out, orbit, handheld follow, whip pan, crane, tracking, 24mm wide, 85mm telephoto. One move per shot; write \"fixed shot\" for a locked camera or it may drift.",
    "Dialogue: speaker + verb + colon + quoted line (she whispers: \"Not yet.\") and add \"lip sync\". Write \"No dialogue\" and \"No background music\" when you want none, or it may add them.",
    "With start_photo: describe only what happens after the frame (motion, plot, camera), not the look. With end_photo too, describe the transition between them.",
    "No negative_prompt param: put exclusions in the prompt (\"Avoid: subtitles, watermark, extra fingers\"). Exact text in quotes, short, with its place.",
  ],
  "recipes": [
    "Draft: resolution 480p, duration 5 (about $0.22). Final: same prompt and seed at 1080p (about $0.18/s, 8 s is about $1.43, ask first).",
    "Reels/TikTok/Shorts: aspect_ratio 9:16, 720p, 8-10 s (about $0.09/s). YouTube: 16:9 1080p. Feed: 1:1 or 3:4.",
    "Set aspect_ratio when there is no image; leave auto with frames or references so it follows the inputs.",
    "Character/product spot: reference_photos [character, product], audio_urls [voice line], 720p, 10 s, audio true.",
    "Edit/extend a clip: source_videos [mj_...] (references total at most 15 s; clip length + duration at most 30 s). Reference video seconds bill too, so the estimate doubles.",
    "User adds their own music: audio false.",
  ],
  "samples": [
    "One continuous shot. A paper lantern festival on a river at night; lanterns drift past as the camera floats slowly downstream at water level, 24mm. Warm glow, rippling reflections. Sound: soft crowd murmur, water, a bamboo flute. No dialogue. Avoid: subtitles, watermark.",
    "(start_photo = portrait; duration 8) Her smile widens into a laugh; the camera slowly pushes in while the light shifts from cool blue to warm amber. She says: \"You actually came.\" Lip sync. No background music.",
    "(reference_photos = woman, cafe; audio_urls = voice clip) Image 1 is the woman, appearance only. Image 2 is the cafe. Voice timbre follows Audio 1. Shot 1 [0-4s]: wide, she enters Image 2 and sits by the window. Shot 2 [4-8s]: close-up, she says to the barista: \"The usual, please.\" Lip sync. Hard cut between shots.",
    "A girl finds a stray cat. Shot 1 [0-5s]: she walks home in the rain, stops under a doorway, handheld follow. Shot 2 [5-10s]: close-up of a wet kitten looking up. Shot 3 [10-15s]: she kneels and holds out her hand, slow push in. Sound: rain, distant traffic, a soft meow.",
    "(source_videos = earlier clip) Edit Video 1: change the red car to a white vintage van; keep everything else in the frame unchanged.",
  ],
  "failures": [
    "Problem: unwanted cuts in a long take. Fix: first line \"One continuous shot\", one camera move.",
    "Problem: invented voices or music. Fix: \"No dialogue\", \"No background music\", or audio false.",
    "Problem: references blend or swap. Fix: name every file's role (Image 2 = background only) and keep each shot to a few subjects.",
    "Problem: misspelled sign or label. Fix: make the still with the text first (Qwen Image 3 Pro or GPT Image 2.6) and use it as start_photo.",
    "Problem: shots feel rushed. Fix: widen that one time range or drop an action; 2-5 s per action.",
    "Problem: MIND rejects frames plus references. Fix: pick one mode per job.",
  ],
  "siblings": [
    "Pick Seedance 2.5 instead when you need 4k, 21:9 or more than 10 reference images.",
    "Pick Kling 4.0 instead when a product or character must stay close to reference photos at up to 4k.",
    "Pick Veo 3.1 instead for the most realistic single hero shot with dialogue (8 s max, flat price).",
    "Pick Gemini Omni Flash 1.2 instead for a quick cheap edit of one clip up to 15 s.",
  ],
},
"minimax-h3": {
  "trigger": r"\b(?:minimax|hailuo)\b(?! ?h3 ?image)",
  "best": [
    "Expressive human acting: faces, gestures, dance, sport; the Hailuo line (H3 is Hailuo 3.0).",
    "Native stereo sound in every clip: dialogue, effects, ambience, music from the prompt.",
    "2k output by default (24 fps), 4 to 15 s in whole seconds.",
    "First frame, last frame or both: animate posters, key art, UI mockups and before/after transitions.",
    "Timed beats inside one clip ([0-3s] ... [3-6s] ...) with natural camera language.",
  ],
  "weak": [
    "Sound cannot be turned off here; strip or replace it in editing if the user brings music.",
    "No references, seed or negative prompt in Daebot: only text or start/end frames.",
    "15 s max; longer pieces mean chaining clips from the last frame.",
    "Small faces in wide shots drift; very fast motion smears.",
    "With a start frame, aspect_ratio is ignored: output follows the image (image sides 0.4 to 2.5 ratio).",
  ],
  "prompt": [
    "Open with length and shape, then the scene: \"8 s, 9:16. A street dancer on a rooftop at dusk...\" Then timeline, camera, sound, limits.",
    "Timeline as timed beats: \"[0-3s] she steps forward... [3-6s] she spins...\". Describe each action as start, movement, end.",
    "Keep subject motion and camera motion in separate sentences: \"She walks toward us. The camera tracks backward at the same pace, waist-up.\"",
    "Camera in film terms: push in, dolly, track left, pan right, rack focus, handheld, locked-off, whip pan, overhead. Bracket commands like [Pan left] are older Hailuo syntax, not needed.",
    "Sound in layers: dialogue in quotes with the speaker (He says: \"We made it.\"), effects tied to a beat ([4s] glass shatters), ambience, and music by instruments.",
    "Write \"no music\", \"no dialogue\" or \"no on-screen text\" to keep them out.",
    "With start_photo/end_photo: describe the motion between them and what must stay fixed (\"keep the white border and the logo still\").",
  ],
  "recipes": [
    "Draft: resolution 768p, duration 6 (about $0.27). Final: 2k (about $0.073/s; 10 s about $0.73).",
    "Reels/TikTok/Shorts text-to-video: aspect_ratio 9:16, 2k, 8-10 s. YouTube: 16:9. Cinematic banner: 21:9.",
    "Animate a still: start_photo only, 6 s, 2k; shape the photo first, since output follows its ratio.",
    "Transition: start_photo + end_photo (before/after, day/night), 5-6 s.",
    "15 s at 2k is about $1.09: ask first, or draft at 768p.",
  ],
  "samples": [
    "8 s, 16:9. Close-up of a young violinist on a dim stage under one spotlight. [0-3s] she closes her eyes and draws a long note. [3-8s] she sways into it, a tear catching the light. Slow push in. Sound: the violin alone, faint hall reverb, no dialogue.",
    "6 s, 9:16. A golden retriever sprints down a wooden dock and leaps into a lake; slow motion as it hits the water, spray in a wide arc. Camera low at water level, locked-off. Sound: paws on planks, big splash, birds.",
    "(start_photo = poster art; duration 6) Animate the poster: the headline slides down into place, the figure turns toward camera, dust drifts in the light. Keep the border and layout fixed. Soft whoosh, low synth swell. No other text.",
    "10 s, 16:9. Medium shot, a chef in a busy kitchen tastes a sauce, frowns, then grins. [0-4s] she lifts the spoon. [4-7s] she frowns. [7-10s] she grins and says: \"Now it's ready.\" Handheld. Sound: sizzling pans, clatter.",
  ],
  "failures": [
    "Problem: the identity changes in a wide shot. Fix: medium or close-up for the key beats.",
    "Problem: fast action turns to mush. Fix: slow it, or split it into two beats.",
    "Problem: unwanted music or speech. Fix: say \"no music\" / \"no dialogue\"; sound itself cannot be switched off here.",
    "Problem: wrong framing from a start frame. Fix: crop or regenerate the still in the target ratio first.",
    "Problem: camera and subject moves blur together. Fix: separate sentences for each.",
  ],
  "siblings": [
    "Pick Wan 3.0 instead for references (images, video, voice), clips up to 30 s, or a silent clip (audio false).",
    "Pick Kling 3.0 instead for first/last frame control with sound you can switch off, up to 4k.",
    "Pick Veo 3.1 Fast instead for realistic dialogue drafts with reference images.",
    "Pick Seedance 2.5 instead for multi-shot stories steered by many references.",
  ],
},
"pixverse-v6-max": {
  "trigger": r"\bpixverse\b",
  "best": [
    "Cheap, cinematic single takes: the maker tuned V6 Max for film, short drama and ads (camera control, realistic light and materials, product look).",
    "Sound as a switch: audio true adds ambience, effects, music cues and short dialogue in the same pass; audio false is cheaper.",
    "Any length from 1 to 15 s in 1 s steps, 360p to 1080p, eight aspect ratios including 21:9 and 4:3.",
    "Fast, very low-cost drafts at 360p or 540p, then the same prompt and seed at 1080p.",
    "Animating one still as the exact first frame (start_photo).",
  ],
  "weak": [
    "Only one image is used, always as the first frame. No end frame, no reference images, no extend or transition modes here.",
    "Treat each clip as one continuous take: the maker's multi-shot cuts need a switch that is not exposed.",
    "Exact choreography, chaotic action and fine text still need retries; add titles and logos in an editor.",
    "Lip sync on long or multi-language lines is draft quality; use Veo 3.1 for a dialogue hero shot.",
  ],
  "prompt": [
    "Literal beats abstract. Name visible things: subject, materials, one camera move, light, sound. Words like \"cinematic\" or \"epic\" add almost nothing.",
    "Core action first. Three sentences of about 50-80 words work best: (1) subject + action + place, (2) one camera move + lens, light, palette, (3) what stays stable + sound.",
    "One camera move per clip: slow push-in, lateral tracking, low-angle follow, orbit, tilt up, aerial drift or a locked-off static shot. Stacked moves cause jitter.",
    "Show speed physically (\"motion blur, dust kicks up behind the wheels\") instead of writing \"fast\".",
    "With audio true, write sound as its own sentence and dialogue in quotes with speaker and tone: Chef (warm): \"Table six is ready.\" One or two short lines.",
    "No negative_prompt here: state what you want instead (\"clean, steady frame, no on-screen text\").",
    "With start_photo, do not re-describe the picture. Say what moves and how the camera moves; the image sets look and aspect ratio (aspect_ratio is ignored).",
    "English prompts are the most reliable; keep any spoken line in the language it should be heard in.",
  ],
  "recipes": [
    "Draft: resolution 360p, duration 5, audio false (about $0.13). Keep the seed, then final at 1080p (about $0.50 for 5 s without sound, $0.63 with).",
    "Reels, TikTok, Shorts: aspect_ratio 9:16, 720p, 8-10 s. YouTube or web: 16:9, 1080p. Feed: 1:1 or 3:4. Banner or film look: 21:9.",
    "Ad or product spot from a packshot: start_photo = product photo, duration 6-8, 1080p, audio true only if the brief wants sound.",
    "15 s at 1080p with sound is about $1.90: get the user's OK first and draft at 540p (about $0.75).",
    "Iterate one thing at a time with a fixed seed so the change you made is the change you see.",
  ],
  "samples": [
    "A matte black smart speaker sits on a walnut desk at sunrise. The camera slowly pushes in from the left, warm light sliding across the metal rim. The LED ring fades to blue as a soft startup chime plays.",
    "(start_photo = woman by a rainy window; audio true) She turns from the glass and lifts her mug, steam curling past her face. Slow push-in to a close-up. Rain taps the window, a kettle clicks off in the background.",
    "A silver hatchback drives along a dry desert road at noon, dust trailing behind the tires. The camera tracks low behind the car, heat haze on the horizon. Engine roar and gravel crunching under the wheels.",
    "A gray-haired chef hands a plated dessert to a young waiter in a bright steel kitchen. Static medium shot, soft overhead light. Chef (calm): \"Table six. Don't run.\" Waiter (grinning): \"Wouldn't dream of it.\"",
  ],
  "failures": [
    "Problem: details at the end of a long prompt get ignored. Fix: move the key action and object into the first sentence and cut to about 80 words.",
    "Problem: jittery or wobbling camera. Fix: one camera move only, or \"locked-off static shot\".",
    "Problem: the subject drifts away from the start photo. Fix: stop describing the photo; describe only the motion, and add \"keep the subject exactly as in the first frame\".",
    "Problem: the person changes between retries. Fix: repeat the same identity words (hair, clothing, accessories) each time and fix the seed.",
    "Problem: misspelled sign or label. Fix: keep on-screen words out of the prompt and add text in post.",
  ],
  "siblings": [
    "Pick Veo 3.1 Fast instead when lip-synced dialogue has to be clean.",
    "Pick Seedance 2.5 instead for planned multi-shot cuts or several reference images.",
    "Pick Kling 3.0 instead when the clip must land on a given end frame (start and end frames).",
    "Pick Grok Imagine Video instead for the very cheapest 480p idea test.",
  ],
},
"ltx-2.5-pro": {
  "trigger": r"\bltx\b",
  "best": [
    "Sound always on: dialogue from quoted text (any language, spoken as written), effects and ambience made in one pass with the picture.",
    "Finer faces, textures and short on-screen text than LTX 2.5 Fast; cinematic single-subject scenes with clear camera language.",
    "Screenplay-style scenes: a few lines of dialogue with action beats between them, timed as written.",
    "Short multi-shot scenes (2-4 shots) written as one paragraph with the cuts named in prose.",
    "Sharp 1080p by default; a seed for repeatable variations.",
  ],
  "weak": [
    "Only 6, 8 or 10 s and 720p or 1080p. No end frame, no reference images, no audio input, no silent mode.",
    "Exact spelling and frame-to-frame text consistency are not guaranteed; composite titles and logos in post.",
    "Chaotic, physics-heavy action smears; plausible everyday motion is reliable.",
    "Crowded frames with many characters, or mixed light sources, lower quality.",
  ],
  "prompt": [
    "One flowing paragraph in present tense, not a shot list or tag soup. Cover six things: shot, scene (light, palette, texture), action, character, camera, audio. Aim for 4-8 sentences for one take.",
    "Give every sentence a verb that does something (walks, turns, exhales). Show emotion with physical cues: \"her shoulders drop and she exhales\", not \"she is relieved\".",
    "Keep camera and subject motion in separate clauses, and say how the subject looks after the move: \"the camera pans right, revealing the crowd behind her\".",
    "Dialogue in quotes with speaker and delivery: He leans in and whispers: \"Not here.\" Name language or accent when it matters. Beats you want must be written (\"a beat of silence\").",
    "Sound in plain sentences: ambient bed, effects tied to the action, and \"no music\" if the user will add a soundtrack. Audio cannot be switched off.",
    "Multi-shot: write the cuts in prose (\"A hard cut to a close-up of...\"), re-identify each person at every cut, and say whether music or dialogue carries across.",
    "With start_photo, the image is the first frame and sets the aspect ratio (aspect_ratio is ignored; ratios past 3:1 get capped). Describe what moves next; stay single-take.",
    "Do not paste prompts written for Kling or Seedance unchanged; their tag and shot-list syntax underperforms here. No negative_prompt.",
  ],
  "recipes": [
    "Spokesperson or line reading: 16:9 or 9:16, duration 8, 1080p (about $0.91). About 15-20 spoken words fit 8 s.",
    "Draft: 720p, duration 6 (about $0.48). Final: same prompt and seed at 1080p.",
    "Short dialogue scene with two exchanges: duration 10, 1080p (about $1.14: ask first).",
    "Animate a still with sound: start_photo = the image, duration 6, 720p for a test.",
    "Social vertical: aspect_ratio 9:16; feed: 1:1; photo framing: 3:2 or 2:3. No 4:5 or 21:9.",
  ],
  "samples": [
    "A street cook at a crowded night market flips noodles in a flaming wok beneath a glowing red sign. Medium shot, the camera slowly pushes in. Oil sizzles and the crowd chatters. He looks up, grins and says: \"Fresh noodles, coming right up!\"",
    "(start_photo = steam train at a misty platform) The locomotive slowly pulls away, red wheels turning as thick steam rolls over the wet stones. The camera holds still. A long whistle blows, then rhythmic chugging and birdsong from the misty forest.",
    "EXT. HARBOR - DAWN. A weathered fisherman in a yellow slicker coils rope on a wooden dock, gulls wheeling overhead. He glances at the sky and mutters: \"Storm by noon.\" A beat. The camera tilts up to dark clouds rolling in. Wind, creaking boards, distant bell buoy, no music.",
    "A wide shot of a rainy intersection at dusk, neon reflected on wet asphalt; a young woman in a yellow raincoat walks toward camera. A hard cut to a close-up under her hood, rain catching the neon, the synth score continuing across the cut. She says quietly: \"He's late.\"",
  ],
  "failures": [
    "Problem: the result looks like a moving still. Fix: add action verbs moment to moment and a named camera move.",
    "Problem: dialogue rushed or clipped. Fix: fewer words, or duration 10; put the pauses you want in the prompt.",
    "Problem: unwanted music under the dialogue. Fix: add \"no music, only room tone and the voices\".",
    "Problem: muddy or inconsistent light. Fix: one light source and one direction per shot.",
    "Problem: misspelled sign. Fix: keep text to one or two short words, prominent, or add it in post.",
  ],
  "siblings": [
    "Pick Veo 3.1 instead for the best photoreal hero shot with dialogue, when budget allows.",
    "Pick PixVerse V6 Max instead for cheap clips where sound is optional or longer than 10 s.",
    "Pick OmniHuman 2.0 instead when the voice is an existing recording.",
    "Pick Seedance 2.5 instead for numbered multi-shot stories with references.",
  ],
},
"gemini-omni-flash-1.2": {
  "trigger": r"\bgemini omni\b|\bomni flash\b",
  "best": [
    "Editing an existing clip (up to 15 s) by plain instruction: swap an object, restyle, relight, change season, move the camera; unmentioned parts stay.",
    "Text- or reference-to-video with native sound, 3-15 s, guided by up to 6 reference images (up to 3 per character, 2 characters).",
    "Reading intent from short prompts: names a complex action or style and fills in the details with world knowledge.",
    "Animated on-screen text and titles in sync with the picture.",
    "Low cost: about $0.02/s at 360p for drafts, about $0.05/s at 720p.",
  ],
  "weak": [
    "Adds its own cuts by default; ask for one continuous shot when you want one take.",
    "1080p and 4k are upscaled from the base render; they add cost more than detail.",
    "Cannot take audio inputs or edit a voice; it cannot add new dialogue to an uploaded clip of a person.",
    "Not for long pieces: an edit keeps the input length (max 15 s), two frames cap at 10 s.",
    "Prompts are evaluated in English; other languages are less reliable.",
  ],
  "prompt": [
    "Edit prompts: say only the change, one change per job: \"Change the butterfly to a bee.\" Add \"Keep everything else the same.\" Chain edits by passing the last job id in source_videos.",
    "New clips: subject, action, setting, camera, light, audio, then exclusions. A plain goal works; detail adds control.",
    "Camera words it knows: one continuous shot, oner, static, locked off, push in, punch in, dolly zoom, whip pan, smartphone or webcam style.",
    "Timing: one cue per line, [0-3s] ... [3-6s] ..., ending at the duration; or \"after three seconds, cut to ...\".",
    "Audio is prompt-only: music genre and mood, ambience, then speech. Dialogue: name the speaker, quote the line, keep it short. Voiceover: say the person on screen does not speak.",
    "No negative_prompt here: write exclusions as sentences: \"No music. No subtitles. No on-screen text.\"",
    "References: reference_photos (or reference_image_urls), up to 6; with a source video, at most 5. Name them by order: \"the woman in the first image\".",
    "Frames: start_photo alone (3-15 s) or start_photo + end_photo (3-10 s); say how the camera travels between them. Frames cannot be mixed with references or a video.",
  ],
  "recipes": [
    "Draft: resolution 360p, duration 8, aspect_ratio 16:9 or 9:16 (about $0.18). Final: 720p (about $0.40 for 8 s).",
    "Edit an earlier clip: source_videos [\"mj_...\"], prompt = the change. No duration: output follows the input (max 15 s).",
    "Reels, TikTok, Shorts: aspect_ratio 9:16. With no reference image, auto means 16:9.",
    "Look-locked clip: reference_photos [p1..p3] for one character, duration 8-10, 720p.",
    "Bigger output: skip 4k (about $0.12/s, upscaled); finish at 720p and run Topaz Video Upscale if needed.",
    "Same take again with one change: pass the same seed (10000-99999).",
  ],
  "samples": [
    "(source_videos = earlier clip) Change the season to deep winter: snow falling, frost on the windows, breath visible. Keep the people, their motion and the camera exactly the same.",
    "(source_videos = skateboard clip) Keep everything the same. Add hand-drawn animated motion lines and sparks trailing from the skateboard wheels.",
    "A cozy ramen shop at night, steam rising from a fresh bowl, neon signs glowing outside the rainy window. Slow push in on the bowl, one continuous shot. Sound: simmering broth and soft city rain. No dialogue. No music.",
    "Night-market food stall, one continuous shot, warm lantern light. [0-5s] Wide on the stall, steam and sparks, crowd noise. [5-10s] Slow push in as the cook plates noodles. [10-15s] Close-up of the bowl; a hand-painted sign behind it reads \"HOT NOODLES\". No dialogue.",
    "(reference_photos = [sneaker]) The sneaker from the first image turns slowly on a matte pedestal, soft key light from the left, shallow depth of field. Keep the logo sharp. Calm ambient music.",
  ],
  "failures": [
    "Problem: unwanted scene cuts. Fix: \"Single continuous shot, no scene cuts.\"",
    "Problem: an edit changed more than asked. Fix: one change per job, plus \"Keep everything else the same.\"",
    "Problem: rejected with 6 references plus a video. Fix: an edit takes at most 5 reference images.",
    "Problem: rejected with start + end frame over 10 s. Fix: duration 3-10 for two frames.",
    "Problem: source clip refused. Fix: trim it to 15 s or less; clips of recognizable real people may be blocked.",
    "Problem: muddled text. Fix: short quoted strings, say where and when they show.",
  ],
  "siblings": [
    "Pick Veo 3.1 instead for the most photoreal dialogue hero shot from scratch.",
    "Pick Veo 3.1 Fast instead for Veo's native-sound look at a flat price per 8 s clip.",
    "Pick Seedance 2.5 instead for clips over 15 s, audio references, or multi-shot stories driven by many references.",
    "Pick Topaz Video Upscale instead to sharpen or enlarge a finished clip without changing it.",
  ],
},
"grok-imagine-video": {
  "trigger": r"\bgrok imagine(?: video)?\b|\bgrok video\b",
  "best": [
    "The cheapest clips in the catalog: about $0.08 for 6 s at 480p. Ideal for idea tests and playful social loops.",
    "Always makes a sound track with the picture: ambience, effects, and dialogue written in the prompt is spoken.",
    "Animating one still as the first frame (output follows the image's shape).",
    "Up to 7 reference images guiding characters, products and places without fixing the first frame.",
    "Long single generations: any length from 6 to 30 s.",
  ],
  "weak": [
    "Sound cannot be turned off; the catalog's \"no sound\" is wrong. Mute or replace it in an editor if the user has their own audio.",
    "480p by default; detail and faces are softer than Veo 3.1, Kling or Seedance. Use it for drafts and fun, not hero finals.",
    "No end frame: a second photo turns the job into reference mode, it is not a last frame.",
    "Lip sync is looser than the 1.5 generation and Veo; keep spoken lines short.",
    "English prompts only are documented; no negative prompt, no seed.",
  ],
  "prompt": [
    "Describe motion, not just looks: who moves, how, in what order, and the camera (static wide, slow zoom in, handheld follow). Short and vivid works; lead with the hook.",
    "One start_photo = image-to-video: the photo is frame one and sets the aspect ratio. Describe only what happens next.",
    "2-7 reference_photos = reference mode: give each image one role and place, cite them as @image1, @image2 (in upload order) and also by description: \"the man from @image1 wears the jacket from @image2\".",
    "Reference mode honors aspect_ratio; keep the cast small and props still.",
    "Sound is always made, so direct it: \"Audio: wind, a distant dog, no music.\" Quoted lines are spoken: she says: \"Back to work.\"",
    "Keep 1 to 3 clear beats per clip; a 30 s request still needs a simple arc or it drifts.",
  ],
  "recipes": [
    "Idea test: 480p, duration 6 (about $0.08). The same at 720p is about $0.15; 1080p about $0.27.",
    "Reels, TikTok, Shorts: aspect_ratio 9:16 (the default is 2:3, so set it). YouTube: 16:9. Feed: 1:1.",
    "Animate a photo: start_photo only, 720p, 6-8 s. The clip takes the photo's shape.",
    "Reference mode at 1080p fails (one image only at 1080p): use 480p or 720p with several images.",
    "Long take: 20-30 s at 720p is about $0.50-0.75, cheap enough for a loop or a background clip.",
  ],
  "samples": [
    "(start_photo = office worker at her desk) A hand reaches into frame and offers her a takeaway coffee. She looks up tired, takes it and says happily: \"Thanks! Back to work.\" She stands and walks out of frame to the right. Office chatter, a printer hums.",
    "Static wide shot of a dollhouse-like apartment block: doors swing open one by one, each revealing a tiny room with little people living inside, a kitchen, a bedroom, an office. Soft music box melody, small footsteps.",
    "(reference_photos = dog photo + red scarf photo; aspect_ratio 9:16) The dog from @image1, wearing the scarf from @image2, bounds through fresh snow toward the camera and shakes off flakes. Low tracking shot. Audio: crunching snow, happy panting.",
    "A paper boat drifts down a rain-soaked street gutter at night, neon reflections rippling. The camera follows at water level, then rises as the boat tips over a drain. Rain patter, a passing car.",
  ],
  "failures": [
    "Problem: unwanted speech or music. Fix: say \"no dialogue, no music, only ambience\"; if it persists, the user mutes it in post.",
    "Problem: 1080p job with several references is rejected. Fix: 720p, or a single start_photo.",
    "Problem: wrong framing in image-to-video. Fix: crop the photo to the target shape first; aspect_ratio is ignored with one photo.",
    "Problem: references ignored or swapped. Fix: fewer images, one role each, cited by @image number and description.",
    "Problem: mushy faces. Fix: 720p, a closer shot, simpler motion.",
  ],
  "siblings": [
    "Pick PixVerse V6 Max instead when the clip must be silent or needs a seed.",
    "Pick Kling 3.0 instead for start and end frame control.",
    "Pick Seedance 2.5 Flash instead for reference-driven drafts that carry over to a Seedance 2.5 final.",
    "Pick Veo 3.1 Fast instead when the dialogue and lip sync must look finished.",
  ],
},
"omnihuman-2.0": {
  "trigger": r"\bomnihuman\b|\btalking (?:avatar|head|photo)\b",
  "best": [
    "One photo plus one voice track becomes a talking or singing performance up to 300 s in a single take: lips, face, head, hands and body follow the audio.",
    "Long explainers, course intros and spokesperson clips at about $0.08 per second (60 s is about $4.70).",
    "Prompt control of gesture, posture, camera move and small interactions (lean on the desk, lift a mug), not just the mouth.",
    "Reads rhythm and meaning in the audio: pauses, emphasis and the beat of a song drive the performance.",
  ],
  "weak": [
    "720p output, no resolution or aspect control: the frame follows the photo. Use an upscale step or Kling Avatar Pro for 1080p.",
    "One audio track: no separate voices routed to different people.",
    "Close-ups can show teeth artifacts and loose mouth shapes on some vowels; demos can look more intense than a normal delivery.",
    "The photo is the whole set: it does not change wardrobe or location. Fix those in the image first.",
  ],
  "prompt": [
    "Needs exactly one photo (start_photo or reference_photos [p1]) and one voice track in audio_urls (mp3 or wav, 4-300 s, under 15 MB). Output length follows the audio; duration only sizes the estimate.",
    "The prompt is optional, max 300 characters. Write behavior, not identity: the photo already holds the face, clothes and room.",
    "Order that works: camera, emotion, speaking state, then actions in sequence. \"Slow push in. Warm and confident, speaks to camera, open hand on key points, then a small nod.\"",
    "Match the prompt's mood to the voice. Say \"sings\" for a song and \"listens\" for silent stretches.",
    "Group photo: say who speaks and who reacts, with positions: \"the woman on the left talks, the man on the right nods\".",
    "Prompt languages: English, Chinese, Japanese, Korean, Spanish, Indonesian.",
  ],
  "recipes": [
    "Talking head: chest-up photo, face lit and unblocked, mouth closed; clean voice with no music bed; duration = audio length. 30 s is about $2.35.",
    "Reels or Shorts: make or crop the photo to 9:16 first (image model, then start_photo), because the video keeps its shape.",
    "Five-minute lesson: one 300 s track is about $23.50. Confirm, or split into 60 s chapters to retry cheaply.",
    "Music clip: the song in audio_urls, prompt \"sings with feeling, sways to the beat, slow orbit\".",
    "Photo rules: 300-6000 px per side, width/height between 0.4 and 2.5.",
  ],
  "samples": [
    "(start_photo = founder headshot, audio_urls = recorded intro) Slow push in. Friendly and confident, speaks to camera, small natural nods, open hand on key points, smiles at the end.",
    "(start_photo = presenter at a counter, audio_urls = product voiceover) Locked-off medium shot. Relaxed and upbeat, she talks to camera, picks up the mug on the second sentence and holds it toward the lens.",
    "(start_photo = illustrated fox character, audio_urls = song) Gentle handheld drift. The fox sings with joy, sways to the rhythm, ears bouncing, eyes closing on the long notes.",
    "(start_photo = two hosts on a sofa, audio_urls = one host's answer) Static wide shot. The man on the left speaks calmly with small gestures; the woman on the right listens, nods and smiles.",
  ],
  "failures": [
    "Problem: stiff or barely moving body. Fix: add sequential actions and a camera move to the prompt; use audio with real pauses and emphasis.",
    "Problem: expression fights the voice. Fix: describe the same emotion the audio carries.",
    "Problem: mouth looks wrong in tight close-ups. Fix: use a chest-up photo rather than a face-only crop.",
    "Problem: job refused. Fix: audio must be mp3/wav, 4-300 s, under 15 MB; one photo only, within the size and ratio limits.",
  ],
  "siblings": [
    "Pick Kling Avatar Pro instead for a 1080p talking head and a longer, more detailed prompt.",
    "Pick Seedance 2.5 instead when the speaker must move through a generated scene with cuts (voice in audio_urls, under 30 s).",
    "Pick Veo 3.1 instead for a short spoken line written as text, with no recorded audio.",
  ],
},
"kling-avatar-pro": {
  "trigger": r"\bkling avatar\b",
  "best": [
    "A talking or singing video from one portrait (start_photo) and one voice or song track (audio_urls), at 1080p.",
    "Lip sync that follows the audio, with facial detail and smoother mouth motion than the standard tier.",
    "Long pieces: the clip runs as long as the audio, up to 5 minutes.",
    "Prompted acting: expression, gestures and a simple camera move on top of the speech.",
    "Works on realistic people, illustrated and stylized characters; speech in English, Chinese, Japanese, Korean and other languages follows the audio.",
  ],
  "weak": [
    "It cannot write or voice the script: bring the audio (record it or make it with a voice tool first).",
    "One person, one fixed scene: the background and outfit come from the photo; no cuts, no scene changes.",
    "Cost grows with audio length: about $0.11 per second, so a 60 s track is about $6.80.",
    "Big body motion and walking are not its strength; it is a presenter, not an actor in a scene.",
  ],
  "prompt": [
    "The words come from the audio. The prompt only directs the performance: emotion, gestures, gaze and camera. A prompt is required, so always write one.",
    "Keep it short and concrete, one or two sentences: \"Smiling warmly at the camera, she gently touches her necklace, calm and confident.\"",
    "Match the prompt to the audio's mood. An angry voice with a \"cheerful smile\" prompt looks wrong; let the audio lead.",
    "Sequence gestures in order: \"raises his hand to adjust his glasses, then points at the camera\".",
    "Camera: one simple move or none: \"slow push in toward the face\", \"subtle handheld\", \"static\".",
    "The photo is the first frame: pick a clear, front-facing, well-lit portrait, head and shoulders or waist up, mouth visible, at the framing you want in the video.",
  ],
  "recipes": [
    "Presenter or explainer: start_photo = head-and-shoulders portrait, audio_urls = voiceover (https), prompt = delivery + gentle push in. Duration does not matter; it follows the audio.",
    "Test before a long piece: run the first 10-15 s of the audio first (about $1.10-1.70), then the full track once the look is approved.",
    "Vertical social clip: give a 9:16 portrait; the output follows the photo's shape (there is no aspect setting).",
    "Song or rap: pass the vocal track; ask for rhythm in the prompt (\"nods to the beat, expressive face\"). A clean vocal syncs better than a full mix.",
  ],
  "samples": [
    "(start_photo = teacher holding a seed packet, audio_urls = lesson voiceover) Patient and gentle as she explains, occasionally glancing at the packet in her hand, keeps a soft smile, natural head movement. Static camera.",
    "(start_photo = man in glasses at a desk, audio_urls = heated rant) He is visibly annoyed in face and body: raises a hand to push up his glasses, then jabs a finger toward the camera. Subtle handheld.",
    "(start_photo = podcast host at a microphone, audio_urls = episode intro) Speaks naturally into the microphone, relaxed eyebrows, small nods, occasional glance at notes. Slow push in toward her face.",
    "(start_photo = illustrated fox character, audio_urls = short sung jingle) Sings with bright eyes and a big smile, ears twitching, sways side to side with the rhythm. Camera static.",
  ],
  "failures": [
    "Problem: mouth out of sync or mumbling. Fix: clean speech without music under it; a front-facing photo with the mouth clearly visible.",
    "Problem: face warps when the head turns. Fix: ask for small head movements; avoid profile or tilted photos.",
    "Problem: stiff or flat delivery. Fix: name the emotion and one or two gestures; check the audio itself has energy.",
    "Problem: hands or props distort. Fix: frame the photo so hands are out of shot or still; leave gestures out of the prompt.",
    "Problem: too costly for a long script. Fix: test a short cut first; for very long talks OmniHuman 2.0 is an option.",
  ],
  "siblings": [
    "Pick OmniHuman 2.0 instead for a cheaper avatar (about $0.08/s) from the same photo and track.",
    "Pick Kling 4.0 or Veo 3.1 instead when the person should act in a scene and the words can go in the prompt (no audio file).",
    "Pick Kling 3.0 with audio true instead for a short spoken line from a start photo with movement beyond talking.",
  ],
},
"topaz-video-upscale": {
  "trigger": r"\b(?:upscale|enhance|sharpen)\b.*\b(?:video|clip)\b|\btopaz\b",
  "best": [
    "Finishing a clip that is already right: more resolution, recovered detail, less noise and compression blocking.",
    "Turning a 720p draft-quality render into a 1440p deliverable, or 1080p into 4k for a big screen.",
    "Factor 1: clean-up at the same size (denoise, sharpen, remove compression artifacts).",
  ],
  "weak": [
    "Cannot fix content: wrong motion, warped hands, melting faces, misspelled signs or bad lip sync stay. Regenerate instead.",
    "Strong upscales can invent texture; fine text and small faces can shift.",
    "Does not change frame rate, length, aspect ratio or sound.",
  ],
  "prompt": [
    "No prompt. Pass one clip: source_videos = [job id from this chat] or video_urls = [https link]. MP4, MOV or MKV, up to 50 MB.",
    "Set duration to the clip's length so the estimate is right; the output always follows the input length.",
    "Pick the factor from the target: 720p x2 = 1440p, 1080p x2 = 4k, 480p x2 = 960p, 480p x4 = 1920p.",
    "Order: fix content first (regenerate or edit the clip), then upscale as the very last step. Upscaling a draft wastes money.",
    "When faces, logos or text must stay exactly as rendered, prefer factor 2 over 4.",
  ],
  "recipes": [
    "Default: upscale_factor 2 (about $0.045/s; a 10 s clip about $0.45).",
    "Factor 4 (about $0.078/s) only for a 480p-540p source going to a big screen.",
    "Factor 1 to clean a noisy or compressed clip without making it bigger.",
    "Upscale only the approved final, never drafts; it is the last step of a workflow.",
  ],
  "samples": [
    "video_generate { model: \"topaz-video-upscale\", source_videos: [\"mj_...\"], upscale_factor: \"2\", duration: 8 }",
    "video_generate { model: \"topaz-video-upscale\", video_urls: [\"https://...clip.mp4\"], upscale_factor: \"1\", duration: 12 }",
    "video_generate { model: \"topaz-video-upscale\", source_videos: [\"mj_...\"], upscale_factor: \"4\", duration: 6 }  (a 480p draft-model clip headed for a big screen)",
  ],
  "failures": [
    "Problem: upload rejected. Fix: under 50 MB and MP4, MOV or MKV; trim or re-encode first.",
    "Problem: waxy, over-sharpened faces. Fix: use factor 2, not 4.",
    "Problem: artifacts still there. Fix: they were in the source; regenerate the clip, then upscale.",
  ],
  "siblings": [
    "Pick Seedance 2.5 instead when 4k is needed from the start.",
    "Pick Gemini Omni Flash 1.2 instead when the clip's content must change, not its sharpness.",
  ],
},
"nano-banana-2.1": {
  "trigger": r"\bnano ?banana(?: ?2(?:\.1)?)?\b(?! ?pro)",
  "best": [
    "Instruction edits on a photo that keep the rest intact: swap clothes, background, light, season or weather, add or remove one object; the edit matches the original light and perspective.",
    "Composites from up to 10 reference photos: a product placed in a new scene, a person dressed in garments from other photos. Google rates it for up to 4 consistent people and 10 objects in one job.",
    "Cheap volume: about $0.02 at 1k, $0.03 at 2k, $0.05 at 4k. Many edit rounds cost less than one premium image.",
    "Text, infographics and in-image translation (signs, labels, menus) while keeping the design; better than earlier Flash image models.",
    "Extreme shapes: 1:4, 4:1, 1:8, 8:1 for web strips and skyscraper ads, plus every common ratio.",
  ],
  "weak": [
    "Small text blurs at 1k. Fine print and dense labels need 2k or 4k, or GPT Image 2.6 at quality high.",
    "Reads loose prompts creatively: it may fill space you left for a headline or reinterpret a vague edit. Say what stays empty and what stays unchanged.",
    "Identity over many images is good, not perfect; check faces at full size.",
    "No negative_prompt, seed or quality switch, and no live web lookups here: it cannot know today's weather, scores or prices.",
    "Not pixel-identical: an edit re-renders the whole frame.",
  ],
  "prompt": [
    "Full sentences, not keyword lists. New image: subject and action, setting, composition (shot size, angle), light, style or medium, then exact text. Open with a verb: Create, Change, Replace, Combine.",
    "Edits: one change, then the keep list. \"Change only the sofa to a brown leather chesterfield. Keep the room, light, camera angle and everything else exactly the same.\"",
    "Photos go in reference_photos (p1, p2...). Cite them by order with a role: \"the woman in image 1\", \"the jacket from image 2\", \"use image 3 only for the color palette\". No @ tags.",
    "Text: quote every word, give font style, size and position, add \"no other text\". For long copy, settle the wording in chat first, then ask for the image.",
    "Say what you want, not what to avoid: \"an empty street at dawn\" beats \"no cars\".",
    "Camera and light words work: wide-angle, macro, low angle, f/1.8 shallow depth of field, three-point softbox, golden-hour backlight, grainy 1980s color film. Name materials: \"navy tweed\", not \"jacket\".",
    "Iterate: each result is a new chat photo. Pass it back with one more change and repeat the keep list. For a series, reuse the same reference set every time.",
    "Set aspect_ratio whenever the format matters; auto lets the model pick.",
  ],
  "recipes": [
    "Quick edit or concept: resolution 1k (about $0.02).",
    "Social final at 2k (about $0.03): 9:16 Stories and Reels covers, 4:5 Instagram feed, 1:1 square, 16:9 YouTube thumbnails and slides.",
    "Print, hero banner or small text: 4k (about $0.05).",
    "Web strips: 8:1 or 4:1 at 2k; skyscraper ad 1:4. Keep any text short and large.",
    "Product video: composite the product at 2k with reference_photos, get the user's OK, then animate the still with start_photo in a video model.",
  ],
  "samples": [
    "(reference_photos [p1]) Using the living-room photo, change only the blue sofa into a vintage brown leather chesterfield. Keep the walls, rug, plants, window light and camera angle exactly the same.",
    "(reference_photos [p1 = woman, p2 = dress]) Dress the woman from image 1 in the blue floral dress from image 2. Keep her face, hair, pose and the background unchanged; fit the folds and shadows to her pose.",
    "A kawaii-style sticker of a happy red panda in a tiny bamboo hat, thick white die-cut border, bold clean outlines, soft cel shading, plain white background.",
    "A minimalist composition: one red maple leaf in the bottom-right of the frame on a vast off-white background, soft light from the top left, the left half left empty for a headline. 16:9.",
    "(aspect_ratio 8:1, resolution 2k) A long web banner of a turquoise coastline seen from above, white sand curving left to right, one small sailboat near the right edge, \"Summer Sale\" in bold white sans-serif on the left third, no other text.",
  ],
  "failures": [
    "Problem: the edit changed more than asked (face, colors, framing). Fix: start with \"Change only...\", list what must stay, and repeat the list on every follow-up.",
    "Problem: small labels misspelled or smeared. Fix: 2k or 4k, fewer and shorter lines in quotes, or move the job to GPT Image 2.6.",
    "Problem: the space planned for text got filled. Fix: \"the left third stays empty, plain background, nothing in it\".",
    "Problem: the wrong item was swapped in a multi-photo composite. Fix: fewer references, each named by order and role, main subject first.",
    "Problem: a character drifts across a series. Fix: reuse the same references (or the best earlier result) and restate hair, outfit and colors.",
  ],
  "siblings": [
    "Pick GPT Image 2.6 instead when exact copy, dense layouts, slides or UI must be right first time.",
    "Pick Nano Banana Pro instead when a face must match its reference closely or one hero image will be inspected at full size.",
    "Pick Imagen 4 Ultra or Seedream 5.5 instead for a plain photoreal still with no references.",
    "Pick FLUX.3 Klein instead for the cheapest many-variation drafts with a fixed seed.",
  ],
},
"gpt-image-2.6": {
  "trigger": r"\bgpt[- ]?image\b",
  "best": [
    "Exact text: headlines, taglines, menus, labels, multilingual copy, placed where the brief says, even in long briefs.",
    "Artifacts written as specs: slides, charts from given numbers, infographics, classroom diagrams, app screens, comic panels, posters.",
    "Edits and composites with up to 16 reference photos: change one object, swap clothing and keep the person, place a product in a scene, translate a graphic's text and keep its layout.",
    "Natural photoreal images when asked for \"photorealistic\" with real texture; good real-world and period context.",
    "A quality dial from low to max: cheap drafts, then finals that carry small print.",
  ],
  "weak": [
    "Slow: complex prompts can take up to 2 minutes.",
    "Cost rises fast with size and quality: 4k at max is about $2.50 per image.",
    "Transparent background is not guaranteed: Daebot cannot set the model's background switch (it runs on auto), so a transparent PNG depends on the prompt. A drawn checkerboard is not transparency.",
    "Edits are not pixel-identical and may \"improve\" what you wanted kept (a label, a cap shape). No masks, markup, SVG or GIF output through Daebot.",
    "Numbers and facts in charts and diagrams can be wrong or invented: give every value in the prompt and check the output.",
  ],
  "prompt": [
    "Lead with the deliverable and its use (\"Create one pitch-deck slide...\", \"A product photo for an online shop...\"), then scene, subject, details, constraints. For complex jobs use labeled sections (Scene:, Subject:, Text:, Style:, Constraints:) or bullets; a plain paragraph also works.",
    "Text: quote every word, give position and typography, say how many times it appears, add \"verbatim, no extra text, no watermarks\". Spell unusual names letter by letter.",
    "Charts and slides: put the real numbers, labels and footnotes in the prompt.",
    "Edits: \"Change only X\" plus a preserve list (face, pose, product geometry, layout, light, labels). Restate it on every follow-up; drift compounds.",
    "References go in reference_photos; name each by number and role: \"image 1 is the scene, place the dog from image 2 next to the woman\". One or two clearly labeled references beat many.",
    "Photoreal: say \"photorealistic\", describe framing, lens feel, light and texture; add \"no glamorization, no heavy retouching\" for natural skin.",
    "No negative_prompt field: write exclusions as plain sentences (\"no logos, no extra text\").",
    "Transparent asset: \"isolated on a fully transparent background, clean alpha edges, no backdrop, checkerboard or shadow\".",
  ],
  "recipes": [
    "Concept or layout check: quality low, 1k (about $0.03).",
    "Social final: quality medium, 1k (about $0.07). 9:16 Stories, 4:5 feed, 1:1 square, 16:9 YouTube thumbnail.",
    "Slides, diagrams, packaging, small text: quality high, 2k (about $0.40); 16:9 or 3:2 for decks, 2:3 or 9:16 for tall infographics.",
    "Print poster or 4k hero: 4k at medium (about $0.62). xhigh or max (about $1.85 to $2.50) only when fine print still fails; ask first.",
    "Banners 3:1 or 21:9; tall strips 1:3 or 9:21.",
  ],
  "samples": [
    "(quality high, aspect_ratio 3:2, resolution 2k) A classroom diagram titled \"How Plants Make Food\" for middle-school students: sunlight, water from the roots and carbon dioxide from the air turn into sugar and oxygen in a leaf. Labels: \"Sunlight\", \"Water\", \"CO2\", \"Sugar\", \"Oxygen\". White background, flat icons, clear arrows, no tiny text.",
    "A photorealistic candid photo of an elderly fisherman mending a net on a small wooden boat, his dog asleep on deck. Medium close-up at eye level, 50mm look, soft coastal daylight, light film grain. Real skin texture, worn materials; no glamorization, no heavy retouching.",
    "(aspect_ratio 9:16) A realistic app screen for a neighborhood farmers market: simple header, four vendors with small photos and categories, a \"Today's specials\" card, hours and location at the bottom. White background, soft green accents, clear type, in a plain modern phone frame.",
    "(reference_photos [p1 = product]) Extract the bottle from image 1 and isolate it on a fully transparent background. Centered, crisp silhouette, no halos. Keep its shape and label text exactly. No backdrop, checkerboard, scenery or shadow.",
    "A four-panel vertical comic. Panel 1: a cat watches its owner leave. Panel 2: the door shuts; the cat turns to the empty room. Panel 3: the cat sprawls on the couch among crumbs. Panel 4: the door opens; the cat sits by it, composed. No text.",
  ],
  "failures": [
    "Problem: a word misspelled or stray text added. Fix: quote the copy, add \"exactly once, verbatim, no other text\", spell odd names letter by letter, raise quality to high.",
    "Problem: small labels unreadable. Fix: raise quality one step or go to 2k; keep the prompt the same so you test one change.",
    "Problem: an edit altered the label, face or product shape. Fix: name the one change and the full preserve list; edit from the original, not a drifted copy.",
    "Problem: the transparent asset came back on white or a painted checkerboard. Fix: retry once with the transparent wording, then deliver on plain white and tell the user.",
  ],
  "siblings": [
    "Pick Nano Banana 2.1 instead for cheap photo edits and composites, or extreme banner shapes (8:1, 1:8).",
    "Pick Ideogram V3 instead for a logo or typographic mark at a few cents.",
    "Pick Qwen Image 3 Pro instead for Chinese headline lettering.",
    "Pick Imagen 4 Ultra or Seedream 5.5 instead for a plain photoreal still with no text.",
  ],
},
"nano-banana-pro": {
  "trigger": r"\bnano ?banana ?pro\b",
  "best": [
    "Careful reasoning before it renders (thinking always on): scenes with many constraints, and real-world knowledge such as recipes, how machines work, period settings.",
    "Infographics, diagrams, storyboards and posters with dense, correctly spelled text; in-image translation and localization.",
    "Brand work: a logo, pattern or artwork applied to products and mockups with the lighting and material kept.",
    "Up to 8 reference photos here; Google rates it for up to 5 consistent people, useful for group shots.",
    "2k costs the same as 1k (about $0.10); 4k about $0.13.",
  ],
  "weak": [
    "About 4 to 5 times the price of Nano Banana 2.1, and Google's own preference tests rate the newer 2.1 higher. Pay for Pro only when its reasoning or face fidelity shows.",
    "No extreme shapes: 21:9 is the widest, no 1:4, 4:1, 1:8 or 8:1.",
    "Slower than Nano Banana 2.1. No negative_prompt, seed or quality switch, no live web lookups here.",
    "Training data ends around early 2025: newer products, events and trends may be unknown. Facts in diagrams can still be wrong.",
  ],
  "prompt": [
    "Describe the scene as prose, not tags: subject and action, location, composition, style. Open with a verb.",
    "Infographics and diagrams: describe the information (steps, parts to label, audience), then the look. \"Create an infographic that shows how to make masala chai\" works because it reasons out the steps.",
    "Text: quote every word, then give each line its own style (\"'10% OFF' in a heavy blocky sans\"), color and position. You may write the prompt in English and ask for the text in another language.",
    "With references: references + relationship + new scene. \"Use the sketch in image 1 as the structure and the fabric in image 2 as the texture; render a 3D armchair in a sunlit living room.\" Pass them in reference_photos, cited by order.",
    "Edits: what changes, what stays. Light and focus edits are strong: \"Turn this scene into night\", \"Focus on the flowers\".",
    "Photo controls: lens and angle (low angle, f/1.8, macro), lighting setups (three-point softbox, chiaroscuro), film and grade (1980s color film, muted teal grade), and named materials.",
    "Ask for small imperfections when realism matters: stray hairs, scuffs, uneven light. Phrase exclusions positively.",
  ],
  "recipes": [
    "Default final: 2k (same price as 1k).",
    "Print, poster or dense infographic: 4k; 2:3 or 3:4 portrait, 16:9 or 3:2 for slides.",
    "Social at 2k: 4:5 feed, 9:16 Stories, 1:1 square.",
    "Storyboard: one frame per call at 16:9 with the same character references each time; animate the approved frames later.",
    "Save money: draft the layout on Nano Banana 2.1 at 1k (about $0.02), then run the final prompt here.",
  ],
  "samples": [
    "(resolution 4k, aspect_ratio 2:3) Create an infographic that shows how to brew pour-over coffee in five numbered steps, small line icons, gram and temperature values on each step, title \"Pour-Over at Home\" at the top. Cream background, dark brown text.",
    "A glossy commercial beauty shot of a minimalist nude-colored moisturizer jar on a warm studio backdrop, soft radiant light. Beside it three lines: \"GLOW\" in flowing brush script, \"10% OFF\" in a heavy blocky sans, \"Your First Order\" in a thin geometric sans.",
    "(reference_photos [p1 = sketch, p2 = fabric]) Using the napkin sketch in image 1 as the structure and the fabric in image 2 as the texture, render a high-fidelity 3D armchair in a sun-drenched minimalist living room.",
    "(reference_photos [p1]) Translate all the English text on the three cans into Korean, keeping everything else the same.",
    "A typographic poster on solid black: the bold letters \"COAST\" fill the center and work as a cut-out window; a sunrise seascape is visible only inside the letterforms.",
  ],
  "failures": [
    "Problem: one word wrong in dense text. Fix: fewer words per block, every word in quotes, 4k; settle the copy in chat first.",
    "Problem: diagram content is plausible but wrong. Fix: list the exact steps and labels instead of letting it infer them.",
    "Problem: people swapped or merged in a group composite. Fix: name each by image number and role, main subject first, no more than 5 people.",
    "Problem: too clean, plastic look. Fix: ask for real texture and small imperfections, name a film stock and a natural light source.",
    "Problem: iteration gets expensive. Fix: iterate on Nano Banana 2.1, finish here.",
  ],
  "siblings": [
    "Pick Nano Banana 2.1 instead for most edits, volume work and extreme banner shapes.",
    "Pick GPT Image 2.6 instead for slides, UI and charts built from exact data.",
    "Pick Kling Image 4.0 instead for 8k print output.",
    "Pick Ideogram V3 instead for a simple logo or wordmark.",
  ],
},
"seedream-5.5": {
  "trigger": r"\bseedream\b",
  "best": [
    "Photoreal people, products, food and interiors at low cost: about $0.02 at 1k/1.5k, $0.035 at 2k, $0.08 at 3k.",
    "Edits that leave the rest of the photo alone: recolor, remove clutter, relight, new background, in several rounds.",
    "Composing one image from up to 10 photos (model, garment, bag, location) by naming each image's role.",
    "Posters, covers and labels with short quoted text set where you say.",
    "3k is about 8 MP (3840x2160 at 16:9), big enough for most print and hero banners.",
  ],
  "weak": [
    "Dense or long text and exact layouts: GPT Image 2.6 is more reliable.",
    "No seed, no negative_prompt, one image per call (no sets in one job).",
    "Transparent background cannot be forced, only asked for in the prompt.",
    "Text-to-image with aspect_ratio auto comes out square: set the ratio. 3k with reference photos needs a fixed ratio.",
  ],
  "prompt": [
    "Write a brief in sentences, not tags: deliverable first (\"A product hero photo for a skincare shop\"), then subject in materials and parts, setting, light with direction, lens and framing, mood. Under about 600 words.",
    "Plan the layout in words: \"product on the right third, plain backdrop on the left for a headline\".",
    "Text: every line in double quotes with position, type style and color, top to bottom; end with \"no other text\".",
    "Exclusions go in plain words at the end: \"no text, no logos, no extra people\".",
    "Edits (reference_photos [p1]): what changes, then a keep list: \"Change only the coat to deep cobalt. Keep her face, pose, the street, framing and light exactly as they are.\"",
    "Several photos: cite by order, \"the woman from image 1 wears the coat from image 2 and carries the bag from image 3 on the steps of image 4\", and name what to keep from each.",
    "Hard-to-describe edit target: draw an arrow or box on the photo first and say \"the object in the red box\".",
  ],
  "recipes": [
    "Concept or chat image: 1k (about $0.02). Final for web and social: 2k (about $0.035). Print or 4K banner: 3k with a fixed ratio (about $0.08).",
    "Instagram feed: 3:4 or 1:1. Stories and Reels covers: 9:16. YouTube thumbnail or web hero: 16:9. Book cover or poster: 2:3. Banner: 21:9.",
    "Start frame for a video: make the still here at 2k in the video's ratio, get the OK, then animate it.",
    "Edits: leave aspect_ratio auto to keep the photo's shape; each reference adds about $0.008.",
    "Cut-out request: \"isolated on a transparent background, no surface, no shadow\"; check the result, it is not guaranteed.",
  ],
  "samples": [
    "A product hero photo for a skincare shop. An amber glass serum bottle with a black dropper cap on a wet black stone slab, fine water droplets on the glass, a single green leaf behind it. Soft top light with a bright rim from behind, macro lens, shallow depth of field. Label reads \"LUMA 02\" in thin white capitals. No other text.",
    "A wide 16:9 website hero for a travel site. A turquoise lagoon from a low drone angle, white beach curving along the left, a row of overwater cabins on the right, one wooden boat in the shallows. Late-morning sun, crisp shadows. Open calm water across the left half left empty for a headline.",
    "(reference_photos [p1 model, p2 coat, p3 bag]; 2:3; 2k) The woman from image 1 wears the coat from image 2, belted, and carries the bag from image 3 on her left shoulder, walking down pale stone steps. Keep her face and hair from image 1, the cut and buttons of the coat, the shape and clasp of the bag. Soft overcast daylight, editorial fashion photo.",
    "(reference_photos [p1 restaurant photo]) Remove the crumpled napkin, the phone and the crumbs; fill those spots with the same oak table. Keep the burger, fries, plate, framing and light exactly as they are.",
  ],
  "failures": [
    "Problem: square image when the user wanted wide. Fix: always set aspect_ratio for text-to-image.",
    "Problem: an edit redraws things it should not. Fix: start with \"Change only ...\" and list what stays (face, pose, background, framing, light).",
    "Problem: invented logos or extra words. Fix: end with \"no other text, no logos\".",
    "Problem: wrong item from a multi-photo set. Fix: one item per photo, cite each by number and say what to take from it.",
    "Problem: 3k refused on an edit. Fix: set aspect_ratio to the photo's ratio instead of auto.",
  ],
  "siblings": [
    "Pick GPT Image 2.6 instead for dense or exact text, layouts and a guaranteed transparent background.",
    "Pick Nano Banana 2.1 instead for identity-keeping edits in very wide or tall shapes or at 4k.",
    "Pick Imagen 4 Ultra instead for the finest photoreal detail from text alone.",
    "Pick Kling Image 4.0 instead for 8k print or one character across many images.",
  ],
},
"kling-image-4.0": {
  "trigger": r"\bkling image\b|\bkling ?4(?:\.0)? image\b",
  "best": [
    "Photoreal stills with natural skin, fabric and light, and very large output: 2k, 4k, and 8k for print.",
    "Multi-reference composition: up to 10 reference photos (person, garment, product, place, style), each cited by tag.",
    "Consistent characters across a series when the same portrait is passed as @image_1 every time.",
    "Long, exact on-image text and layouts (posters, product pages, signage): quoted text renders in English, Chinese, Japanese, Korean, Spanish and Portuguese.",
    "Matching color grading or typography from a reference image.",
  ],
  "weak": [
    "One image per call here (no batch or series mode); run a prompt a few times and keep the best.",
    "Pricier than everyday models (about $0.06 at 2k, $0.10 at 4k, $0.16 at 8k); not the pick for quick drafts.",
    "Asking for a \"poster\" invites invented credits, dates and web addresses unless you rule them out.",
    "References with busy backgrounds leak into the result.",
  ],
  "prompt": [
    "Cite references as @image_1, @image_2 ... in the order of reference_photos, exactly that spelling (lowercase, underscore). A tag with no matching photo (or @Image1) is rejected. With no tag, MIND appends \"References: @image_1 ...\" and roles are guessed.",
    "Give each reference one job, then end with a keep list: \"Keep the lamp's shape, brass finish and walnut base exactly as in @image_1.\" Two or three references usually beat ten.",
    "Write a full brief, not a line: subject and action, place, light, lens and camera height, then palette, contrast and grain. A short prompt gives a generic postcard look.",
    "For busy scenes, place things left to right with a color each, then the person, then the light.",
    "Text: put every word that should appear in quotes, say font feel, size and position, and add \"no other text\".",
    "A portrait reference also carries its pose: describe the new pose you want.",
    "For a wide format, also say it in words (\"ultrawide view\") besides aspect_ratio.",
  ],
  "recipes": [
    "Default: resolution 2k, aspect_ratio set for the destination (4:5 is not offered: use 3:4 for portrait feed, 9:16 Stories, 16:9 YouTube thumbnails, 1:1 feed).",
    "Character sheet: plain wall, even light, full outfit visible, 3:4, 2k. Reuse it as @image_1 in every later scene with the same trait list.",
    "Product in scene: clean product photo on a plain background as @image_1, scene described in words, 4k for an ad.",
    "Print or billboard: 8k (JPEG output, large file). For screens 2k is enough.",
    "aspect_ratio auto follows the prompt and references; set it explicitly when the platform matters.",
  ],
  "samples": [
    "Wide still from an independent film: a salt works on a flat coast in the last minute of dusk, a woman in a faded blue work jacket rakes salt into a low white ridge, wind in her hair. Muted palette, low sun from the left, 35mm lens at eye level, soft grain, no text anywhere.",
    "(reference_photos = desk lamp product photo) Place the lamp from @image_1 on an oak study desk beside an open notebook at night, warm pool of light, a window with city lights behind, shot at 50mm. Keep the lamp's shape, brass finish and base exactly as in @image_1.",
    "(reference_photos = courier character sheet; aspect_ratio 3:4) The courier from @image_1 waits at a tram stop at night in the rain, leaning on the pole and looking down the street. Keep her face, short black bob, orange jacket and grey bag as in @image_1. Neon reflections on wet asphalt, 85mm.",
    "Minimal concert poster, 2:3: a single paper crane in mid-flight over a deep indigo field. Title at the top in bold condensed sans: \"NIGHT FLIGHT\". Below it, smaller: \"Live at the Harbor Hall, June 14\". No other text, no credits, no logos.",
  ],
  "failures": [
    "Problem: job rejected at once. Fix: a tag with no photo behind it (@image_3 with two photos, @Image1, a handle with @). Match tags to reference_photos order.",
    "Problem: invented small text on posters. Fix: list every allowed line in quotes and add \"no other text, no credits, no dates, no web addresses\".",
    "Problem: character drifts between images. Fix: same portrait as @image_1 and the same trait wording every time.",
    "Problem: wrong details taken from a reference. Fix: one role per reference and a keep list per image.",
    "Problem: bland, washed-out look. Fix: name the light, lens and a few concrete objects.",
  ],
  "siblings": [
    "Pick Nano Banana 2.1 instead to edit a photo by instruction while keeping everything else.",
    "Pick GPT Image 2.6 instead for dense UI, infographics or a transparent background.",
    "Pick Ideogram V3 instead for logos and typographic marks.",
    "Pick Seedream 5.5 instead for cheaper photoreal stills when 2k is enough.",
  ],
},
"grok-imagine-image-2.0": {
  "trigger": r"\bgrok imagine image\b|\bgrok image\b",
  "best": [
    "Strong photoreal stills from plain-language prompts at a low flat price (about $0.02); xAI reports top-3 arena ranks for generation and editing.",
    "Instruction edits of one photo, or combining up to 5 photos (subject, product, outfit, setting, style).",
    "Product, food and lifestyle shots where the right object, count and material matter.",
    "Bold concept art and stylized looks for quick iterations.",
  ],
  "weak": [
    "No seed, no negative prompt, no resolution or quality choice; one image per call.",
    "Exact typography and dense text are not its strength.",
    "Long avoid lists backfire: the listed objects tend to appear.",
    "No 4:5, 3:4 or 21:9 here; text-to-image with aspect auto falls back to 1:1.",
  ],
  "prompt": [
    "Subject first: one sentence naming the subject, its form, what holds it and the setting. Mood, film stock or an avoid list up front gives a stand-in subject.",
    "Then in this order: details and focal point (materials, count, camera angle), art direction (2-3 named props, color fields), light (source, direction, hardness, bright enough to read), color, composition (crop, what stays sharp).",
    "Describe one photograph in prose, 4-6 sentences for a single still. Say the thing you want to see (\"brushed steel with fine horizontal grain\"), not what it is not.",
    "Name objects exactly (plate vs bowl vs skillet) and state texture once; repeated texture words land on the wrong surface.",
    "Edits (reference_photos): lead with the 1-3 changes, then one sentence keeping subject, angle, crop and props. Do not paste a full new prompt; it restages the scene.",
    "Several references: refer to them by order and role (\"the woman in the first image wearing the coat from the second\"). Output shape follows the first image unless you set aspect_ratio.",
    "If a fix does not land, change the words and point at the part (\"the strap shows creases where it bends\"); repeating \"more realistic\" makes it worse.",
  ],
  "recipes": [
    "Photo series: lock aspect_ratio 3:2 for every image so the set sits together.",
    "Social: 9:16 for Stories and Reels covers, 1:1 for feed, 16:9 for YouTube thumbnails and slides.",
    "Edit keeping the original shape: reference_photos = [p1], aspect_ratio auto.",
    "Composite: reference_photos = [person, product, set], up to 5, aspect_ratio set to the target.",
    "Need a print-size file: generate here, then Topaz Image Upscale at 2 or 4.",
  ],
  "samples": [
    "A pair of white leather low-top sneakers with gum rubber soles, seen from a low three-quarter angle. Laces loosely tied, soft creases at the toes, the left shoe a little ahead. Pale gray concrete against a warm off-white wall. Hard morning sun from the right, long sharp shadows, soft fill. 50mm product photo, both shoes sharp.",
    "A woman in her sixties with short silver hair laughs while potting a small olive tree at a wooden workbench, her hands dusted with dark soil. Terracotta pots and a steel trowel beside her. Bright warm window light from the left. 35mm photo at eye level, waist up, face in sharp focus.",
    "(reference_photos = [wrist photo]) Replace the metal watch strap with brown leather with cream stitching. Keep the same wrist, shirt cuff, angle and desk.",
    "A Greek salad in a cream ceramic bowl from a slight overhead angle: cucumber, tomato, red onion, irregular feta crumbles, wrinkled black olives in olive oil. Butter-yellow linen on terracotta, a fork on the rim. Hard summer sun with flash, bright and vivid.",
  ],
  "failures": [
    "Problem: a stylish picture with the wrong subject. Fix: open with the subject sentence; move mood and style words to the end.",
    "Problem: an edit restaged everything. Fix: list only the changes, then one keep-the-rest sentence.",
    "Problem: an edit barely changed anything. Fix: do not start with \"keep everything\"; start with the change.",
    "Problem: dark, murky result. Fix: ask for bright, readable light; drop \"underexposed\" or \"crushed shadows\".",
    "Problem: extra copies of a prop. Fix: give counts (\"one spoon\") and name each object once.",
  ],
  "siblings": [
    "Pick GPT Image 2.6 instead for exact text, layouts and infographics.",
    "Pick Nano Banana 2.1 instead for identity-safe photo edits that need a resolution choice.",
    "Pick FLUX.3 Klein instead for many seeded variations at the lowest price.",
    "Pick Imagen 4 Ultra instead for the finest photoreal detail with a negative prompt.",
  ],
},
"flux-2-pro": {
  "trigger": r"\bflux ?\.?2\b",
  "best": [
    "Commercial product and brand stills: packshots, hero shots and lifestyle composites with a clean, finished look.",
    "Multi-reference composites from up to 8 photos: put the product from one image into the scene or style of another.",
    "Exact brand colors: hex codes tied to a named object (\"the cap in color #0047AB\") are followed closely.",
    "Short typography on packaging, signs and posters when the words are quoted and placed.",
    "Photoreal looks driven by real camera language (body, lens, aperture, film stock).",
  ],
  "weak": [
    "No seed and no negative prompt: you cannot lock a layout and change one thing; rerun or reword instead.",
    "Tops out at 2k. For print use Topaz Image Upscale afterward or a 4k model.",
    "Long copy and dense layouts (menus, infographics, UI) still slip; that is GPT Image 2.6 work.",
    "Slower and about 3x the price of FLUX.3 Klein; do not use it for bulk variations.",
  ],
  "prompt": [
    "Order matters: subject, action, style, context. Earlier words weigh more, so the product and its key trait go first.",
    "Length: 30-80 words for most jobs, 80+ only for complex scenes. 10-30 words is fine for style exploration.",
    "No negative prompt: say what you want. \"Sharp focus throughout\", not \"no blur\"; \"an empty street\", not \"no people\".",
    "Photoreal: name the gear (\"shot on a medium-format camera, 80mm, f/2.8, soft window light\" or \"Kodak Portra 400 look\"), not \"professional photo\".",
    "Text: exact words in quotes plus placement, size and type feel: The label reads \"COLD BREW\" in bold condensed sans, centered. Hex for text color works too.",
    "References: pass photos as reference_photos; they are image 1, image 2 ... in that order. Give each a role: \"the jar in image 1 filled with the capsules from image 2, keep the exact logo\".",
    "Structured prompts work: a JSON object with scene, subjects (description, position, action, colors), style, color_palette (hex list), lighting, mood, background, composition, camera (angle, lens, depth_of_field). Use it for multi-subject or brand-locked shots.",
  ],
  "recipes": [
    "Draft at resolution 1k (about $0.03), final at 2k (about $0.04). Same prompt; nothing else to switch.",
    "Platforms: 1:1 or 3:4 for feed (no 4:5 here), 9:16 for Stories/Reels covers, 16:9 for web banners and YouTube, 3:2 or 2:3 for print-style photos.",
    "Product on a new set: reference_photos [product], aspect_ratio set explicitly; with references, auto copies image 1's shape.",
    "Composite: reference_photos [product, scene, style frame] (up to 8), one role sentence per image, then the light and camera line.",
    "Text-only with aspect auto gives 1:1; always set aspect_ratio for a non-square job.",
  ],
  "samples": [
    "Studio packshot of a matte ceramic pour-over coffee dripper in color #2F4F4F on a pale sandstone plinth, warm beige backdrop, single soft key light from the left with a gentle rim light, long soft shadow, shot on a medium-format camera, 80mm, f/4, minimal premium ad look.",
    "(reference_photos = sneaker, city street) The sneaker from image 1 resting on the wet curb from image 2 at night, puddle reflections of neon, low angle at ground level, shallow depth of field, keep the exact stitching and sole color of the sneaker.",
    "A sushi restaurant entrance at dusk with paper lanterns; the text \"OPEN\" glows in red neon letters above the sliding door, wet stone path, cinematic 35mm photo, 3:2.",
    "Hyperreal blister pack on a clean olive-green surface: bright pink 3D letters spelling \"GLOW\" press against the stretched plastic film, realistic tension wrinkles and highlights; a small barcode sticker bottom left reads \"NEW\".",
  ],
  "failures": [
    "Problem: product details drift (logo, label, shape). Fix: pass the product photo as image 1, say \"keep the exact logo and label\", and describe the product the same way every time.",
    "Problem: a reference has no visible effect or bleeds into everything. Fix: give every image a named role; drop images the prompt does not use.",
    "Problem: hex color lands on the wrong thing. Fix: tie each code to one object; never \"use #FF0000 somewhere\".",
    "Problem: unwanted output shape after an edit. Fix: set aspect_ratio; auto follows the first reference.",
    "Problem: garbled small print. Fix: fewer, larger words; set fine print later or use GPT Image 2.6.",
  ],
  "siblings": [
    "Pick FLUX.3 Klein instead for cheap drafts, many variations, a fixed seed, or 4k output.",
    "Pick Nano Banana 2.1 instead for conversational edits that must keep a real person's face.",
    "Pick GPT Image 2.6 instead for dense, exact text, infographics and UI mockups.",
    "Pick Imagen 4 Ultra instead for photoreal people and fine skin detail with no references.",
  ],
},
"flux-3-klein": {
  "trigger": r"\bflux ?\.?3\b|\bklein\b",
  "best": [
    "The cheapest good stills: about $0.009 at 1k, so drafts, A/B options and volume jobs cost almost nothing.",
    "Native 4k output (not upscaled) at a few cents.",
    "Instruction edits on a photo: recolor, swap an object, change a sign's words, remove something, restyle.",
    "Combining a product or person with a scene or style from other photos (up to 10 accepted; 1-4 works best).",
    "Seeded iteration: same seed plus one changed clause keeps most of the layout.",
  ],
  "weak": [
    "A compact model: fine detail, hands and eyes are less reliable than FLUX.2 Pro or Imagen 4 Ultra at close range.",
    "A built-in prompt rewriter is always on: it fills gaps with its own choices, so vague prompts drift and invent details.",
    "No negative prompt.",
    "Long copy and small print; keep text to headlines, labels and buttons.",
  ],
  "prompt": [
    "Write a full scene caption, in this order: framing (shot, angle, where the subject sits), subject with action, background, light. End with a style line: medium, lens, depth of field, palette.",
    "Short prompts still run but get the model's defaults. Three or four words leads to generic results and invented label text.",
    "No negative prompt: state absences as facts: \"a plain unlabeled bottle\", \"an empty street\", \"no other text on the screen\".",
    "Text: exact words in quotes, with position and size: huge condensed capitals \"DINNER, SORTED.\" in the upper third. Any sign, tag or screen you do not quote fills with fake lettering, so quote it or call it blank.",
    "Edits: name the target, the change and what stays: \"change only the backpack to dark green, keep everything else unchanged\". Hex works: \"to #E01075\".",
    "References: reference_photos are image 1, image 2 ... in order. Give each a role: \"the man from image 1, same face and beard, walking down the lane from image 2\". An unmentioned image has unpredictable influence.",
    "Style transfer: name the traits to copy (\"bold flat shapes, no outlines, the palette of image 1\") so it copies the treatment, not the subject.",
    "Fix the seed, change one clause at a time, then raise resolution for the keeper.",
  ],
  "recipes": [
    "Exploration: resolution 1k, a fixed seed (e.g. 1234); try seed 1235, 1236 only when the user wants options.",
    "Final for social or web: 2k (about $0.014). Print or large display: 4k (about $0.036).",
    "Aspect: 9:16 Stories/Reels, 16:9 YouTube or web, 3:4 or 1:1 feed (no 4:5), 21:9 banners, 9:21 tall phone wallpapers.",
    "Photo edit: reference_photos [p1], aspect_ratio auto (keeps the photo's shape), resolution 1k or 2k.",
    "Text-only with aspect auto gives 1:1; set aspect_ratio for any other shape.",
  ],
  "samples": [
    "Wide side-on shot at court level, a tennis player on the left third of the frame lunging for a low backhand, open clay court to the right, empty stands behind, late afternoon sun raking across the court. Sports photography, 200mm, frozen motion, warm orange palette.",
    "Close product shot, centered: a frosted glass dropper bottle with a matte white cap and a plain unlabeled body, filled with pale pink serum, on wet grey slate with a few water drops, soft diffused overhead light. Clean beauty editorial, 100mm macro, shallow depth of field.",
    "(reference_photos = storefront photo) Change the shop name on the awning to \"Hollin & Pell\" in the same gold serif letters; keep the chalkboard sign, windows and everything else unchanged.",
    "Isometric illustration of a tiny coffee shop on a floating island, a single path of stepping stones, soft pastel palette, clean vector shapes, gentle shadows, plain cream background, no text.",
  ],
  "failures": [
    "Problem: the result adds things you did not ask for. Fix: the rewriter filled a gap; describe framing, background and light yourself so nothing is left open.",
    "Problem: fake words on signs, labels or screens. Fix: quote the exact words or say the surface is blank; add \"no other text\".",
    "Problem: edit changes more than asked. Fix: \"change only the ...; keep everything else unchanged\", and name what must stay.",
    "Problem: the same product looks different across scenes. Fix: one packshot as the only reference and the identical product description in every prompt.",
    "Problem: product looks pasted onto the scene. Fix: ask for a shadow and light that match the scene from the scene image.",
    "Problem: output shape follows the wrong photo. Fix: put the photo whose shape you want first, or set aspect_ratio.",
  ],
  "siblings": [
    "Pick FLUX.2 Pro instead for the commercial hero shot after the Klein draft, or brand-locked hex and JSON prompts.",
    "Pick Nano Banana 2.1 instead to keep a real person's identity through several edits.",
    "Pick MiniMax H3 Image instead for cheap text-only stills when you need 4:5 or 5:4.",
    "Pick GPT Image 2.6 instead when spelled text and dense layout must be exact.",
  ],
},
"qwen-image-3-pro": {
  "trigger": r"\bqwen\b",
  "best": [
    "Dense text layouts in one pass: posters, menus, newspaper pages, infographics, packaging, storyboards.",
    "Native text in about 12 languages, Chinese and English on the same image; legible down to small type at 2k.",
    "UI and screen mockups: web pages, app screens, game and live-stream overlays.",
    "Edits and composites with up to 3 input images.",
    "negative_prompt and seed supported.",
  ],
  "weak": [
    "1k and 2k only; no 4k (upscale with Topaz Image Upscale).",
    "Prompt rewriting is always on here and may alter quoted text or add stray lettering: proofread every word.",
    "Accented Latin text (diacritics) and very small type are the usual spelling failures.",
    "Only 3 input images; not the best for keeping a person's identity through an edit.",
  ],
  "prompt": [
    "Lead with the job (\"a 2:3 bilingual concert poster\"), then layout top to bottom, then subject, light, style.",
    "Every word that must appear goes in quotes, typed in its own script: headline \"新年快乐\". Described text (\"a sign about the sale\") gets invented copy.",
    "Place text by relation, not pixels: \"across the upper third\", \"directly beneath\", \"bottom edge\", \"larger than the subtitle\". Give weight and style: bold condensed caps, brush calligraphy, script.",
    "Two scripts in one row: say \"on the same line\". Separate dense blocks with \"thin rules between sections\".",
    "End with \"no other text\" so empty space is not filled with lettering; put what keeps creeping in in negative_prompt (\"watermark, extra text, garbled characters, blurry\").",
    "Edits: pass photos in reference_photos (image 1, 2, 3 in that order). Say what changes and what stays: \"Replace the sign text in image 1 with \"OPEN\"; keep the wall, light and angle.\"",
  ],
  "recipes": [
    "Draft at 1k (about $0.036); final with small text at 2k (about $0.067).",
    "Always set aspect_ratio: the default is 16:9, edits included. Poster 2:3 or 3:4; Instagram feed 1:1 or 3:4; Stories 9:16; YouTube thumbnail 16:9; banner 21:9.",
    "Fix the seed while you change one text line at a time.",
    "Edit: reference_photos [p1], aspect_ratio matching the photo, resolution 2k. Each input image adds about $0.003.",
  ],
  "samples": [
    "A 2:3 Lunar New Year poster. A red lantern street at dusk fills the lower two thirds. Across the top, \"新年快乐\" in large gold brush calligraphy; directly beneath, \"Happy New Year\" in small white spaced capitals on the same center line. No other text.",
    "A café chalkboard menu, front view, warm light. Title \"TODAY'S MENU\" across the top in bold white chalk caps. Below, three lines with thin chalk rules between them: \"Flat white 4.50\", \"Oat latte 5.00\", \"Matcha 5.50\". Small doodle of a cup in the corner. No other text.",
    "A mobile app onboarding screen mockup on a phone, 9:16. Soft gradient background, a simple plant illustration in the center, headline \"Grow every day\" below it, a rounded green button \"Get started\" near the bottom edge. Clean UI, no other text.",
    "(reference_photos = product photo) Place the bottle from image 1 on a sunlit marble counter with a small card beside it reading \"Limited Edition\" in thin serif. Keep the bottle's shape, color and label unchanged.",
  ],
  "failures": [
    "Problem: a word comes back changed or extra lettering appears. Fix: shorter quoted strings, end with \"no other text\", fix the seed and rerun; for must-be-exact copy use GPT Image 2.6.",
    "Problem: edited photo comes back 16:9. Fix: set aspect_ratio to the photo's shape.",
    "Problem: small text unreadable. Fix: 2k, fewer lines, larger type.",
    "Problem: two languages misaligned. Fix: \"on the same line\" per row, or stack them explicitly.",
  ],
  "siblings": [
    "Pick GPT Image 2.6 instead when every character must be exact, or for transparent backgrounds and up to 16 references.",
    "Pick Ideogram V3 instead for logos and wordmarks.",
    "Pick Wan 2.7 Image Pro instead for 4k or edits with up to 9 images.",
    "Pick Nano Banana 2.1 instead to edit a photo while keeping a person's identity.",
  ],
},
"wan-2.7-image-pro": {
  "trigger": r"\bwan ?2\.7\b",
  "best": [
    "Text-to-image up to 4k at one flat price per image: 1k, 2k and 4k cost the same.",
    "Multi-image edits and composites with up to 9 input images (swap, fuse, restyle).",
    "Extreme banners and strips: 8:1 and 1:8, plus 21:9.",
    "Readable text in many languages, signage and labels; a seed to repeat a look.",
  ],
  "weak": [
    "With input images: 2k max and no aspect_ratio (MIND rejects 4k or a ratio there); output follows the inputs.",
    "No 2:3, 3:2 or 4:5: use 3:4 for portrait posters and feeds.",
    "Slower than budget models; not the cheapest for quick drafts.",
    "No negative prompt; state exclusions in the prompt.",
  ],
  "prompt": [
    "One clear paragraph: subject and action, setting, composition, light, style, color, then text in quotes with its place.",
    "For complex scenes spell out spatial relations and counts: \"exactly three boats, the red one in front, the lighthouse on the right third\".",
    "Edits: pass photos in reference_photos and cite them by order, image 1, image 2 ...: \"Put the graffiti from image 2 onto the car in image 1; keep the car's shape, angle and the street.\"",
    "Say what stays as clearly as what changes: lighting, camera angle, background, texture.",
    "One edit per pass with a fixed seed; then chain the next change.",
    "No in-prompt tags needed; plain \"image 1\" wording works.",
  ],
  "recipes": [
    "Text-to-image hero: resolution 4k (same price as 1k, about $0.067), aspect_ratio 16:9 for web/YouTube, 9:16 Stories, 3:4 posters and feeds, 1:1 square.",
    "Website banner or header: 8:1 at 4k; tall scroll or app strip: 1:8.",
    "Edit: reference_photos [p1, p2], resolution 2k, no aspect_ratio.",
    "Repeatable series: fix seed and change one phrase per image.",
  ],
  "samples": [
    "A misty mountain monastery at sunrise, prayer flags fluttering in the foreground, warm light breaking through the clouds over the valley, wide landscape, painterly realism. (aspect_ratio 21:9, resolution 4k)",
    "A long panoramic website header: a calm coastline from left to right, dawn sky fading from peach to blue, a single sailboat at the far right third, generous empty sky on the left for a headline. (aspect_ratio 8:1, resolution 4k)",
    "(reference_photos = car photo, graffiti photo) Transfer the graffiti design from image 2 onto the side of the car in image 1. Keep the car's shape, color of the windows, camera angle, street and lighting unchanged.",
    "(reference_photos = food photo) Replace the herbs on top of the noodles in image 1 with sliced red chili, keeping the bowl, steam, composition, lighting and realism the same.",
  ],
  "failures": [
    "Problem: MIND refuses the edit. Fix: drop aspect_ratio and use 1k or 2k when you pass images.",
    "Problem: the edit changes too much. Fix: list what must stay unchanged; one change per pass.",
    "Problem: elements from several inputs blend. Fix: name each image's job (image 1 = scene, image 2 = pattern only).",
    "Problem: wrong count or placement. Fix: give exact numbers and positions relative to the frame.",
  ],
  "siblings": [
    "Pick Nano Banana 2.1 instead to edit a person while keeping their identity, or for 4k with references.",
    "Pick Kling Image 4.0 instead for up to 8k or the same character across a series.",
    "Pick Qwen Image 3 Pro instead for dense bilingual text with a negative prompt.",
    "Pick FLUX.2 Pro instead for product shots from a product photo.",
  ],
},
"minimax-h3-image": {
  "trigger": r"\bminimax h3 image\b|\bh3 image\b",
  "best": [
    "Very low cost stills: 1k and 2k cost the same (about $0.01), 4k about $0.031.",
    "Follows layouts closely: exact counts, positions, camera height and side, labeled foreground/midground/background.",
    "Longer text blocks: posters, infographics, app screens, multi-panel guides.",
    "Named reflections and shadows (wet streets, chrome, under-furniture shadow) and 4k detail.",
    "Stills that become a start frame for MiniMax H3 video.",
  ],
  "weak": [
    "Text-to-image only in Daebot: no reference photos or edits.",
    "Your prompt is rewritten into a detailed English prompt first, so the seed does not reproduce an image and short prompts get the model's choices.",
    "auto aspect lets the rewriter pick the shape: set aspect_ratio when it matters.",
    "Text still needs proofreading (names, prices, dates); hands can go wrong.",
  ],
  "prompt": [
    "Full sentences in this order: subject, action, camera and layout, look (light, color, style), words, limits. Style words go last, not first.",
    "Open with the task and where it will run: \"A square product tile for a store's new-arrivals page.\"",
    "Layout before detail: counts as numbers (\"exactly three\", \"no other people\"), positions relative to the frame (\"left third\", \"bottom edge\"), camera height and side.",
    "Words to render go in quotes, in the language they must appear in, with placement and size for each line.",
    "End with limits: \"No text, logos or watermark.\" when no words are wanted; ask for blank signs and name tags.",
    "Avoid contradictions; they can produce two images in one.",
  ],
  "recipes": [
    "Default 2k costs the same as 1k: never drop to 1k to save money.",
    "Final or print: 4k (about $0.031).",
    "Instagram feed 4:5 or 1:1; Stories/Reels cover 9:16; YouTube thumbnail 16:9; Pinterest 2:3; banner 21:9.",
    "Volume concepts: run several prompt variants at 2k instead of reusing a seed.",
    "Start frame for MiniMax H3: generate at the video's shape (9:16 or 16:9) since the clip follows the image.",
  ],
  "samples": [
    "Flat-lay of a breakfast table seen straight from above: exactly two croissants on the left, a bowl of berries in the center, a cup of black coffee on the right, linen napkin along the bottom edge. Bright morning window light from the top left, soft shadows. No text, logos or watermark.",
    "A chalkboard menu on a bakery wall, front view at eye level. \"Morning Menu\" in large white letters at the top; below, \"Sourdough 6\" and \"Cinnamon roll 4\" in smaller chalk script. Warm interior light. No other text.",
    "An older street musician in a long gray coat plays a saxophone under a stone bridge at dusk, seen from a low angle on his left side. Wet cobblestones reflect the lamp light; a few blurred passers-by in the background. Cinematic, cool blue with amber highlights.",
    "A clean infographic, 4:5: title \"3 Steps to Better Sleep\" across the top; three panels stacked below, each with a simple icon and one line: \"Dim the lights\", \"No screens after 10\", \"Same wake time\". Flat vector, navy and cream.",
  ],
  "failures": [
    "Problem: same seed gives a different image. Fix: expected with prompt rewriting; vary the prompt instead.",
    "Problem: extra or missing objects. Fix: \"exactly N\" and \"no other ...\".",
    "Problem: odd shape with auto. Fix: set aspect_ratio.",
    "Problem: misspelled words. Fix: shorter quoted lines, proofread; for exact copy use Qwen Image 3 Pro or GPT Image 2.6.",
    "Problem: subject buried under style. Fix: lead with who and what, style last.",
  ],
  "siblings": [
    "Pick FLUX.3 Klein or Seedream 5.5 instead for cheap edits with reference photos.",
    "Pick Qwen Image 3 Pro instead for bilingual text with a negative prompt.",
    "Pick GPT Image 2.6 instead when text must be exact.",
    "Pick Nano Banana 2.1 instead to edit a photo or keep a person's identity.",
  ],
},
"ideogram-v3": {
  "trigger": r"\bideogram\b",
  "best": [
    "Logos, wordmarks and lettering concepts where the words are the design.",
    "Posters, flyers, covers, stickers and social graphics with a short headline set into the art.",
    "Text that is part of the scene: neon signs, murals, embroidery, shop fronts, packaging.",
    "Cheap, fast concept rounds: turbo is about $0.02 an image; seed and negative prompt are available.",
  ],
  "weak": [
    "Text-to-image only here: no reference photos, no edits. It cannot place the user's existing logo or product.",
    "Output is about 1 megapixel (no resolution setting); upscale with Topaz Image Upscale for print.",
    "Long text: every extra word adds typos. Body copy and fine print belong in a layout tool.",
    "Non-Latin scripts and accented letters are unreliable; use Qwen Image 3 Pro for Chinese.",
    "Five shapes only: 1:1, 4:3, 3:4, 16:9, 9:16.",
  ],
  "prompt": [
    "Open with a one-sentence summary: image type, main subject, tone. Then subject details, action, setting, light, framing, finish.",
    "Keep it under about 150 words: the 3.0 model weakens or ignores words past that, even though the field takes 5,000 characters.",
    "Text: exact words in double quotes, spelled and cased as wanted, named early in the prompt. Several blocks: describe each with its words, style and position, top to bottom.",
    "Describe lettering by shape and mood (bold geometric sans, chunky slab serif, flowing brush script, retro curved lettering), not by font name.",
    "Logos: say \"flat vector logo, centered, plain white background, no other text\" and keep the scene simple; simple scenes give cleaner letters.",
    "Prompt expansion may be on by default: a short prompt can come back with extra props, style and mood. Write the full prompt yourself when you need it literal.",
    "negative_prompt takes a comma list (\"blurry, extra text, watermark, misspelled letters\"). If it conflicts with the prompt, the prompt wins, so never list something the prompt asks for.",
    "Colors in words (\"warm brown on cream\"); hex codes are not documented for this version.",
  ],
  "recipes": [
    "Logo concepts: quality turbo (about $0.02), 1:1, one image per idea; final pick rerun at quality \"quality\" (about $0.056) with the same seed.",
    "Default balanced (about $0.04) for one-off posters and social graphics.",
    "Shapes: 9:16 Stories/Reels/TikTok covers, 16:9 YouTube thumbnails and banners, 1:1 feed and avatars, 3:4 posters and portrait feed.",
    "Seeded variations: keep the seed, change only the wording or the color line.",
    "Mockups of the chosen mark (cards, storefronts) need a reference model: pass the logo image to Nano Banana 2.1 or FLUX.2 Pro.",
  ],
  "samples": [
    "Flat vector logo for a bakery called \"Rise & Crumb\": a single wheat stalk bending to form the R, warm brown on cream, rounded friendly serif wordmark below, centered, generous empty space, no other text.",
    "A risograph-style concert poster: two overlapping pink and teal circles, grainy print texture, the headline \"NIGHT SHIFT\" in huge condensed capitals across the top, \"Friday 9 PM\" small at the bottom, off-white paper.",
    "Product photo of a green glass bottle centered on a cream pedestal, soft window light, minimal studio; the label reads \"FIELD TONIC\" in thin rounded sans-serif.",
    "A bright mural on a brick wall in a sunny alley, the phrase \"Inspire Daily\" painted in large brush strokes, a bicycle leaning below, wide shot, 16:9.",
  ],
  "failures": [
    "Problem: misspelled or dropped letters. Fix: shorter words and fewer of them, text early in the prompt, then rerun; each run is another attempt.",
    "Problem: extra props, styles or text you did not ask for. Fix: write the full prompt (prompt expansion fills short ones) and add \"no other text\".",
    "Problem: logo comes back as a busy scene or a photo of a sign. Fix: say \"flat vector logo, plain white background, centered\" and drop scene words.",
    "Problem: a negative_prompt item still appears. Fix: remove that item from the main prompt; describe the wanted look instead.",
    "Problem: too small for print. Fix: Topaz Image Upscale at upscale_factor 4.",
  ],
  "siblings": [
    "Pick GPT Image 2.6 instead for long or dense text, infographics, UI and transparent backgrounds.",
    "Pick Qwen Image 3 Pro instead for Chinese with English text.",
    "Pick FLUX.2 Pro or Nano Banana 2.1 instead to put an existing logo or product on a mockup (they take references).",
    "Pick FLUX.3 Klein instead for cheap illustrations and scenes where text does not matter.",
  ],
},
"imagen-4-ultra": {
  "trigger": r"\bimagen\b",
  "best": [
    "Photoreal text-to-image stills with fine detail: portraits, food, landscapes, wildlife, product hero shots.",
    "Follows photography language closely: shot distance, camera position, lens, film type, lighting.",
    "Painting and illustration looks named by medium or movement: watercolor, charcoal, pastel, impressionism, pop art.",
    "Short on-image text: a title plus a slogan.",
    "Flat price, about $0.07 per image.",
  ],
  "weak": [
    "Text-to-image only: no reference photos, no edits.",
    "The model reads about 480 tokens (roughly 1,500 to 1,900 characters) even though the tool accepts 5,000; the rest may be dropped.",
    "Google lists negative prompting as not supported for Imagen 4. negative_prompt is passed on but may be ignored.",
    "Five real shapes: 1:1, 3:4, 4:3, 9:16, 16:9 (no 4:5, no 21:9), and no resolution choice.",
    "Long or dense copy fails. Google has retired Imagen in favor of Nano Banana, so this model may leave the catalog.",
  ],
  "prompt": [
    "Order: subject, then context and background, then style. Start photos with \"A photo of...\"; for art name the medium: \"a watercolor painting of...\", \"a charcoal drawing of...\".",
    "Short prompts work; add detail step by step. Keep it to one paragraph, well under 300 words.",
    "Photo modifiers it knows: close-up, zoomed out, aerial, from below; natural, dramatic, warm or cold light; bokeh, motion blur, soft focus; 35mm, 50mm, macro, fisheye, wide angle; black and white, Polaroid.",
    "Lens by subject: portraits 24-35mm, food, insects and plants macro 60-105mm, sports and wildlife telephoto 100-400mm with fast shutter, landscapes wide angle 10-24mm.",
    "Quality words help: \"4K HDR\", \"studio photo\", \"taken by a professional photographer\", \"detailed\".",
    "Text: at most 2 or 3 phrases, each about 25 characters or less, in quotes, with a size (small, medium, large) and a general font feel. Placement varies; regenerate if needed.",
    "Exclusions: describe the clean scene positively (\"an empty beach\"). If you use negative_prompt, write a plain comma list (\"people, umbrellas, boats\") without \"no\" or \"don't\".",
    "seed: reuse the same seed and prompt to compare one-word changes; results may still vary.",
  ],
  "recipes": [
    "Always set aspect_ratio; do not rely on auto.",
    "Portrait or editorial: 3:4. Feed post: 1:1 (for 4:5, use Nano Banana 2.1).",
    "YouTube or web hero: 16:9. Reels or Stories background: 9:16.",
    "Exploration: fix a seed, change one modifier per try.",
    "Need an edit afterwards: pass the result to Nano Banana 2.1 in reference_photos. Need print size: Topaz Image Upscale at 2x or 4x.",
  ],
  "samples": [
    "A photo of a corn stalk at golden hour, 4K HDR, taken by a professional photographer, macro lens, dew on the leaves, warm backlight.",
    "Close-up photo of a woman in her 20s on a city street, street photography, movie still, 35mm, shallow depth of field, muted orange warm tones.",
    "A poster with the text \"Summerland\" in large bold font as the title and the small slogan \"Summer never felt so good\" below it, a sunlit beach with long shadows, retro travel-poster palette.",
    "Black and white photo of a scruffy terrier wearing round sunglasses on a park bench, soft overcast light, 50mm, film grain.",
    "(aspect_ratio 16:9) Aerial photo of a winding river through autumn forest, wide angle, morning mist in the valleys, cold blue shadows and warm orange trees.",
  ],
  "failures": [
    "Problem: text garbled. Fix: 25 characters or less per phrase, at most 3 phrases, regenerate; or use GPT Image 2.6 or Ideogram V3.",
    "Problem: an unwanted element keeps appearing. Fix: remove its word from the main prompt and describe the scene positively; do not rely on negative_prompt.",
    "Problem: late parts of a long prompt ignored. Fix: cut to the essentials, subject first.",
    "Problem: looks like a render, not a photo. Fix: start with \"A photo of\", add lens, film type and natural light.",
    "Problem: the model is refused or unavailable. Fix: tell the user and offer Seedream 5.5 or Nano Banana 2.1.",
  ],
  "siblings": [
    "Pick Seedream 5.5 instead for cheaper photoreal stills up to 3k, or edits of an existing photo.",
    "Pick Nano Banana 2.1 instead for anything with reference photos, edits or a 4:5 feed shape.",
    "Pick GPT Image 2.6 instead for more than a title and a slogan of text.",
    "Pick FLUX.2 Pro instead for a product shot that must match the real product photo.",
  ],
},
"topaz-image-upscale": {
  "trigger": r"\b(?:upscale|enlarge|enhance|sharpen)\b.*\b(?:image|photo|picture)\b|\btopaz\b",
  "best": [
    "Enlarging a finished image for print, big screens or crops: factor 2 doubles width and height, 4 quadruples them.",
    "Recovering detail and removing noise and JPEG blocking from a small or compressed photo.",
    "Factor 1: clean-up at the same size.",
  ],
  "weak": [
    "Cannot fix content: wrong anatomy, garbled text, bad composition or the wrong product stay. Edit or regenerate first.",
    "Can invent fine texture; tiny text and small faces may shift at factor 4.",
    "One image per job, JPG, PNG or WEBP up to 10 MB. No prompt, no style change.",
  ],
  "prompt": [
    "No prompt. Pass one photo: reference_photos = [\"p3\"] (a chat photo or an image made earlier), or reference_image_urls = [https link].",
    "Pick the factor from the target: a 1024 px image x2 = 2048 px, x4 = 4096 px. Print at 300 dpi needs about 3000 px for 10 inches.",
    "Fix content first (edit or regenerate), then upscale as the last step; never upscale drafts.",
    "When text, logos or a known face must stay exactly as they are, prefer factor 2 over 4.",
  ],
  "recipes": [
    "Screen and social: factor 2 (about $0.056).",
    "Print or poster from a 1k-2k image: factor 4 (about $0.11).",
    "Factor 1 to clean a noisy or compressed image without changing its size.",
    "Upscale the approved final only, as the last step of a workflow.",
  ],
  "samples": [
    "image_generate { model: \"topaz-image-upscale\", reference_photos: [\"p3\"], upscale_factor: \"4\" }",
    "image_generate { model: \"topaz-image-upscale\", reference_photos: [\"p1\"], upscale_factor: \"1\" }",
    "image_generate { model: \"topaz-image-upscale\", reference_image_urls: [\"https://...photo.jpg\"], upscale_factor: \"2\" }",
  ],
  "failures": [
    "Problem: upload rejected. Fix: convert to JPG, PNG or WEBP under 10 MB.",
    "Problem: plastic skin or crunchy edges. Fix: factor 2 instead of 4.",
    "Problem: text still garbled. Fix: regenerate with GPT Image 2.6, then upscale.",
  ],
  "siblings": [
    "Pick Kling Image 4.0 instead when a new image can be made at 8k directly.",
    "Pick Nano Banana 2.1 instead when content must change before enlarging.",
  ],
},
}

SECTIONS = (  # (key in T, heading); "Inputs and limits" goes after "weak"
    ("best", "Best at"),
    ("weak", "Weak at / avoid for"),
    ("prompt", "How it reads prompts"),
    ("recipes", "Settings recipes"),
    ("samples", "Sample prompts"),
    ("failures", "Failure modes and fixes"),
    ("siblings", "Pick another model when"),
)
missing = set(BY) - set(T)
if missing:
    sys.exit("no hand-written entry in T for: " + ", ".join(sorted(missing)))
gone = set(T) - set(BY)
if gone:
    print("note: in T but no longer in the catalog (their skill folders are left alone; delete them by hand): " + ", ".join(sorted(gone)))
bad = [f"{k}.{s}" for k, e in T.items() for s, _ in SECTIONS if not e.get(s)]
if bad:
    sys.exit("empty sections in T: " + ", ".join(bad))

# Where MIND's catalog is known to be wrong (checked against the maker's docs on 2026-12-04). Applied only while the catalog
# still says otherwise, with a note on stdout so the override is removed once MIND's catalog is fixed.
CATALOG_FIX = {
    "minimax-h3": {"native_audio": True},          # every clip has generated stereo sound; it cannot be turned off
    "grok-imagine-video": {"native_audio": True},  # the clip always has a generated sound track; prompt dialogue is spoken
}

def limits(m):
    i = dict(m["inputs"]); out = []
    for k, v in CATALOG_FIX.get(m["id"], {}).items():
        if i.get(k) != v:
            print(f"note: {m['id']}: catalog has {k}={i.get(k)!r}; the skill says {v!r} (see CATALOG_FIX)")
            i[k] = v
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

for mid, e in T.items():
    if mid not in BY:
        continue
    m = BY[mid]
    tool = "video_generate" if m["kind"] == "video" else "image_generate"
    name = f"media-{mid}"
    desc = f"{m['name']} ({m['maker']}) {m['kind']}: " + "; ".join(m["best_for"]) + "."
    body = [f"# {m['name']}", "", f"Model id: `{mid}`. Tool: `{tool}`. Made by {m['maker']}."]
    for key, heading in SECTIONS:
        body += ["", f"## {heading}"] + [f"- {x}" for x in e[key]]
        if key == "weak":
            body += ["", "## Inputs and limits (the live catalog wins if it differs)"] + [f"- {x}" for x in limits(m)]
    body += ["", "## Price", price(m)]
    text = "\n".join(body)
    if len(text) > MAX_BODY:
        sys.exit(f"{name}: body is {len(text)} chars; keep it under {MAX_BODY} so it fits one turn next to media-studio")
    head = "\n".join(["---", f"name: {name}", f"description: {desc}", f"triggers: {e['trigger']}", f"needs: {tool}", "priority: 45", "license: FSL-1.1-ALv2",
                      "source: daebot (own text; inputs and prices from MIND's media catalog, prompting guidance checked against the model makers' public docs)", "---", ""])
    os.makedirs(os.path.join(OUT, name), exist_ok=True)
    with open(os.path.join(OUT, name, "SKILL.md"), "w") as f:
        f.write(head + text + "\n")
    print(name, len(text))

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
