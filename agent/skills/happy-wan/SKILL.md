---
name: happy-wan
description: Write HappyWan (Alibaba) video prompts that work. Multi-shot lists with hard cuts, timed beats, quoted dialogue, a sound line, written endings, numbered references, and edit or extend wording.
group: media-studio
triggers: \b(?:happy ?wan(?: prime)?|black falcon|wan ?4(?:\.0)?)\b
tools: video_generate, web_fetch
needs: video_generate
priority: 45
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill happy-wan (Dec 2026); patterns distilled from Kie.ai and Alibaba official example prompts and credited community prompts (short excerpts, credited inline)
---
# HappyWan prompting

HappyWan is Alibaba's video model from the HappyHorse and Wan teams, released 7 Dec 2026. Before launch it was tested anonymously as "Black
Falcon" and some sites called it "Wan 4.0"; that was never its name. HappyWan Prime is the faster, pricier tier with the same inputs.

What it does in one pass: 2 to 45 s clips at 24 fps (480p, 720p, 1080p) with synced dialogue, music and effects; several shots with hard cuts
in one generation; up to 50 reference images, 10 reference videos and 10 audio clips; precise edit and extend of a source clip. Weaker than
Seedance 2.5 on extreme camera moves and crowded choreography; expect some background stutter on hard camera moves. There is no seed (a re-run
is a new take) and no negative prompt (exclusions go in the prompt).

## Running it
- If the media catalog lists a HappyWan model, call `video_generate` with it. If not, the same prompt structure works well on `wan-3.0`
  (see media-wan-3.0), which shares the reference-role style.
- Cost scales with seconds, resolution and input reference-video seconds. Draft at 480p and a short duration, then re-run the keeper at 1080p.
  State the cost and get a yes before any paid call. Duration "model picks" bills whatever length it chooses.
- First and last frame modes never mix with reference images. Edit and extend take the source clip; extend returns only the new segment, so
  join it to the original yourself.
- The MIND Prompts library (m-i-n-d.ai/prompts) carries a HappyWan collection of the official example prompts; use them as few-shot models.

## What separates great HappyWan prompts
These are patterns distilled from the official and community examples, not an official rule set.

1. **Write a shot list, not a scene.** Give the count and how shots join: "in four shots with hard cuts" (Kie Playground default); "nine-shot
   2.39:1 sequence" (@adilinthewild). Without a number it tends to make one long take. For a single take say so first and firmly: "One single
   unbroken FPV drone shot, no cuts..." (Kie Prime default). Camera rules go at the front.
2. **Give every shot a camera, and give camera motion a physical cause.** "Aerial wide shot", "close tracking shot along the side";
   "every camera jolt has a physical cause" (@adilinthewild) is the line most often credited for believable scale.
3. **Time the beats on long clips.** "Shot 1 (0-3 s)..." or "0-4 seconds... 4-8 seconds...", or a GLOBAL STYLE block followed by numbered
   beats. About one sentence per shot. Strong prompts run 40-120 words; 45 s multi-shot pieces run 150-300.
4. **Write the ending.** "Hold on her face as the room goes silent"; "the camera holds on the empty scene for a beat". Clips drift in the last
   seconds unless the final beat is scripted or locked with a last frame.
5. **Quote dialogue; name the speaker and language or accent; keep lines short.** `says, in a soft British accent: "I took the job. In Lisbon."`
6. **Write a sound line and say it lasts.** Official showcase prompts end `Sound: ..., all continuing to the very last frame.` Undescribed
   audio gets whatever the model guesses.
7. **Exclusions go in the prompt.** "No subtitles, no background music; keep rain and footsteps." "No studio lighting, no beauty filter, no
   captions or text."
8. **Spell exact on-screen text.** Kie locks lettering like "exactly three capital letters, K, I and E, spelling the short word "KIE" and nothing
   else". For a swap: replace "CHERRY POP" with "LIME RUSH"... keep the lettering stable and readable.
9. **Name each reference's job, numbered in upload order per media type.** "Image 1 is the skater, Image 2 is her skateboard, Image 3 is the
   location." "Image 1 is the character and Video 1 is the motion reference." "Audio 1 is the song."
10. **Edits: say what changes and what stays.** "Change the season in Video1 to winter... keep the people and camera movement the same."
    **Extend: describe only what happens next.** "Continue Video1: the drone keeps flying..."
11. **Image-to-video: motion, camera and sound only; never re-describe the look.** "She turns her head from the window toward the camera,
    smiles slightly... Slow push-in. Soft city ambience." With both frames: "Start exactly on the first frame and end exactly on the last frame."
12. **Close with one style tag, the same across shots.** "Photorealistic, 35mm film look." "Cel-shaded anime." "Stop-motion claymation, 12 fps feel."
13. **Short prompts work too.** "A giant spider tearing through a burning container port at night." (@chetaslua) gave a 21 s multi-shot clip
    with sound; the model plans coverage itself. Use the full structure when you need control.

## Skeleton
`[N]-shot [aspect] [genre], [duration]. [Global style: light, lens, grade]. Shot 1: [camera] + [action]. Shot 2: ... [Speaker] says in
[language/accent]: "[short line]". Final shot: [explicit ending]. Sound: [ambience], [music], [effects], continuing to the last frame.
[Exclusions]. [Style tag].`

## Example (official Kie docs sample)
"A red vintage tram climbs a steep street in Lisbon at golden hour, passengers waving from the windows, the bell ringing as it passes the
camera. Cinematic, smooth tracking shot."

## Rules
- When quoting a collected prompt, copy it exactly and credit its source. Never present an invented prompt as a collected one.
- Avoid real brands, celebrities and teams; check outputs for stray logos.
- Confirm before any paid generation.
