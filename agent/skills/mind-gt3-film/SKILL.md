---
name: mind-gt3-film
description: Blender-to-real car film. A Blender previz of a real car re-rendered as live action by HappyWan scene by scene, then cut, scored and given matched transitions; the method behind MIND's approved GT3 film.
group: media-workflows
triggers: \b(?:gt3 (?:film|video|commercial|ad)|blender[- ]to[- ](?:real|live[- ]action)|car (?:film|commercial|ad|reel)|(?:race|sports) car (?:film|commercial|video)|previz (?:to|into) (?:real|live[- ]action))\b
tools: bash, read_file, write_file, view_photo, video_generate, media_workflow, mind_query, mind_remember
needs: video_generate
priority: 42
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill mind-gt3-film (Dec 2026); the method of a 34 s 9:16 car film approved after 14 versions
---
# Blender-to-real car film (the GT3 method)

A 30-40 s vertical (9:16, 1080x1920) car film: a Blender previz locks every camera move and timing, HappyWan re-renders it as live
action one homogeneous sequence at a time, and the edit adds the cuts, a music bed and a matched transition on every cut. Use the
blender skill for Blender itself, happy-wan for prompt wording, and video-motion-transfer when the source is real footage.

## 0. Direct first
Have the vision before touching Blender: what is cool, what the viewer should feel. Write the shot list first. Every shot is a different
angle with a reason, and the car's branding must read from the front and the side.

## 1. Car and brand
- **Model:** a real, licensed car model (for example a CC-BY model from Sketchfab, credited). Strip the maker's badges and add the
  brand's decals.
- **Livery:** one strong base colour with the wordmark on both doors and the wing and the brand mark on the roof. Keep extra text off
  the car: on the approved film the rear carried only a plate with the brand mark, and a model-name word on the tail was removed.
- **Driver:** if the owner appears, use their own reference photos, a fixed outfit described exactly (the approved film used a crisp
  white long-sleeve button-up, sleeves to the wrists), and say what each hand does (one hand on a plain gear knob, one downshift).

## 2. Blender previz (the blueprint HappyWan follows)
- Headless Blender, EEVEE; run renders in parallel processes. Several shots may reuse scene frames with a different camera per frame.
- **Physics:** no sine wobble, slip or roll. Motion comes only from road curvature and speed. A car wobbling in place in a tracking shot
  reads as fake, and a whole shot was cut for it.
- Sparse stand-ins for scenery (the 1-tree method: "1 = 100" spelled out in the prompt); detail only on the car and singular objects.
- **Check every frame before spending:** contact-sheet every shot with `view_photo` and fix artifacts (a stray ground patch under a low
  front angle) before any paid render.
- **Sequences stay homogeneous:** exterior, cockpit and engine, tunnel and exit are separate sequences. A wide exterior at the edge of an
  interior sequence keeps its CGI look, so never mix them.

## 3. HappyWan re-render (Standard 1080P, one sequence at a time)
- HappyWan Standard, 1080P, edit mode, duration taken from the video, aspect adaptive. Standard was the right call; Prime was not needed.
  Price the run first (`media_workflow` action "plan"), weigh it with the user, and run only on the user's explicit yes. "Send" means
  1080P, never a 480P test unless one is asked for.
- **References:** Image1 the wordmark, Image2 the brand mark, then driver photos for cockpit sequences only.
- **Prompt pattern (100-250 words):** "Using Video1, a rough Blender 3D layout animation, as the blueprint, re-render as real live-action
  ..., ARRI Alexa 35"; lock every camera move, cut and timing and name each shot; name each reference's job; spell the lettering exactly
  ("exactly four capital letters, M, I, N and D"); state the plate rule in words; one Sound line with ONE continuous engine note that
  "never revs up or restarts" across cuts; negatives (no CGI look, no other text, no music, no dialogue).
- **Tunnel:** one unbroken take, "no cuts inside the tunnel". When the camera tilts down from the ceiling lights it lands on the FRONT
  of the car; check the previz camera before rendering.

## 4. The edit (do these up front)
- Trim to land each beat: cut a head-on pass right after the car whooshes past the lens plus 3 frames (earlier felt too short); go from
  the portal entry straight to the light tilt-down with no dwell.
- Hard joins with 0.12 s audio fades to kill clicks.
- **Music bed:** a dark cinematic trap bed (about 75 bpm) offset so the drop lands on the tunnel entry; engine on top, music at about
  0.45, loudnorm to -14 LUFS.
- **A transition on every cut, matched to its moment, with a sound:**

  | Cut | Picture | Sound |
  |---|---|---|
  | Pass-by | sideways directional-blur smear + shake | whoosh |
  | Into a drone shot | vertical whip | whoosh |
  | Into the cockpit | rumble shake | sub boom |
  | Downshift | short shake | thump |
  | Into the engine | zoom punch | whoosh |
  | Fire to tailpipe | white-hot backfire flash + hard shake | boom |
  | Into the tunnel | light strobe flash | whoosh |
  | Tunnel exit | daylight bloom | whoosh |

- **End card:** the wordmark on black, about 2.8 s.
- **Delivery:** a new versioned filename every version, plus a 4.5 Mbps share copy. Show it in the chat; post only on the user's
  explicit yes.

## 5. Notes from the owner, as rules
- Scenes long enough to land: no 2-second machine-gun cuts; hold each shot for more than 1 s.
- One continuous engine sound; never the same rev-up at every cut.
- Always a music bed under the engine.
- Clean and smooth, real physics, no AI slop: no wobble, no floating.
- Show the car from the front and the side with the decals readable.
- Once the user says "leave it", stop touching it.

## Keep it in MIND
`mind_query` the brand's film playbook first. After each round, `mind_remember` the final file, the prompts that worked, the credits
spent and every note the user gave with the rule it teaches, so the next film starts from them.
