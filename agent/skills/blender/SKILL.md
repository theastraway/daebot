---
name: blender
description: Blender work from the agent. Headless bpy scripts and renders, realistic rigged people (MPFB 2 + MakeHuman CC0), cloth and soft-body handoff to a GPU solver, imported models and rig inspection.
group: blender
triggers: \b(?:blender|bpy|\.blend\b|cycles render|eevee|geometry nodes|makehuman|mpfb|rigged (?:character|human)|3d (?:scene|render|previz|animation)|previz|cloth sim\w*|soft[- ]body|garment sim\w*|render (?:a |the )?(?:still|frame|turntable) in 3d)\b
tools: bash, read_file, write_file, edit_file, view_photo
needs: bash
priority: 40
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill blender (Dec 2026)
---
# Blender

For anything built or rendered in Blender on the user's machine: scenes, previz, product shots, characters, cloth, animation checks.
Work headless and script everything, so every render can be rebuilt from a file.

## Setup check (first time in a session)
1. Find Blender: `blender --version` on the PATH, else `/Applications/Blender.app/Contents/MacOS/Blender` on a Mac. Note the version; the
   API changes between major versions.
2. Run scripts headless: `blender -b [scene.blend] --python script.py -- <args>`. Arguments after `--` reach the script through
   `sys.argv[sys.argv.index("--") + 1:]`.
3. Blender ships its own Python with numpy. The system `python3` often has no numpy, so run mesh and array checks inside
   `blender -b --python`, not outside it.
4. If Blender is missing, say so and offer the official installer. Never install add-ons or extensions without the user's go.

## Working rules
- **One build script per scene.** It clears the default scene, builds everything, sets the camera and lights, and renders. Re-run it
  after each change rather than hand-editing a .blend.
- **Render a small still first.** Check framing, exposure and materials at 25-50% resolution and low samples, look at it with
  `view_photo`, then render the full frame or the animation.
- **Units are meters.** Scale imported assets to real size (a car is about 4.5 m long, a person about 1.7 m), put the ground at z=0.
- **Colour management:** AgX (Blender 4+) with a "Medium High Contrast" look is a safe default. Bright studio lights blow dark cloth to grey;
  lower the light energy before touching the material.
- **Show the result.** Every turn that renders ends with the image in the chat, the script path, and the exact command to re-render.

## Realistic people (no blob mannequins)
Use real rigged, clothed, skinned humans from **MPFB 2** (the MakeHuman add-on for Blender) and the **MakeHuman CC0 system assets**
(clothes, hair, skins, eyes, brows, lashes). Both are free; the assets are CC0.
- Build the body with the MPFB human service, then add skin, eyes, brows, lashes, hair and **always clothes** (bodies are anatomically
  complete).
- **Pose by direction, not by bone axes:** write a helper that points a bone along a direction in the character's own frame (left, forward,
  up) and keys quaternions on a given frame. Bone-local Euler values differ per rig and break silently.
- Default rig bone names: `upperarm01/02`, `lowerarm01/02`, `wrist` (there is no `hand`), `upperleg01`, `lowerleg01`, `spine01-05`,
  `neck01-03`, `head`.
- **Recolour a garment** by mixing the base colour toward the target while keeping the AO map for folds; printed logos on stock clothes
  disappear, which is usually what you want.
- **Logos on clothes:** a plane carrying the PNG, projected along its own normal onto the cloth (shrinkwrap) and parented to a spine bone,
  so it follows the pose. Do not apply rotation to that plane: the projection then fires straight down and misses.

Gotchas that each cost a render:
1. MPFB purges every material with zero users while it builds a human. Give your scene's not-yet-assigned materials a fake user first.
2. `ShaderNodeMix` sockets share names across data types: for RGBA use the indices (inputs 0 Factor, 6 A, 7 B; output 2).
   `inputs["A"]` returns the hidden float socket.
3. Walk cycles with location keys slide the feet. Use a proper cycle or root motion.

## Imported models (glb, gltf, fbx)
- `bpy.ops.import_scene.gltf(filepath=...)`. Many exports arrive under a root empty that carries a Y-up fix and a scale. Parent the whole
  hierarchy to a new empty, measure the world bounding box, scale to real size and set it on the ground.
- Find wheels by object name (wheel, rim, tire, tyre) to spin them; find glass by material name (glass, window) and give it transmission.
- Keep heavy assets under about 600k faces for a responsive EEVEE preview; decimate if needed.
- Check the license of every downloaded model before it goes in public or paid work (see the sketchfab skill) and keep the credit line.
- For brand work, remove third-party badges and wordmarks (meshes or texture regions named badge, logo, emblem) unless the user owns them.

## Cloth and soft bodies
Blender's built-in cloth is fine for simple drapes. For garments on a moving character, layered clothing or heavy contact, a learned GPU
solver such as **NeDO** (github.com/zhojyu/nedo, Apache-2.0) is far faster and more stable. It needs **Linux with an NVIDIA CUDA GPU**;
it does not run on a Mac.
1. **Export from Blender:** the animated body (constant vertex count; decimate to about 10-30k vertices) and each garment in its start
   pose, fitted around the body and not intersecting. Write positions in meters, converting Z-up to Y-up, as the npz arrays the solver's
   scene loader expects (garment positions, rest positions, velocities, triangles, component id; body vertices per frame, triangles,
   timestamps).
2. **Solve on the GPU box:** clone the repo at a pinned commit, create its conda env, write a config pointing at the sequence
   (300 Hz sim, save every 10th step for 30 fps), run inference with the shipped checkpoint.
   Tuning: stiffer cloth = raise `tri_ke`/`tri_ka`; softer folds = lower `edge_ke`; heavier fabric = `density`; cloth slipping = raise
   `friction`; fast motion tunnelling = raise `body_contact_radius` and solver iterations.
3. **Import back:** one mesh per garment driven by a point cache (PC2 + Mesh Cache modifier), fps and frame range set; add Subdivision
   Surface after the cache for render smoothness. Hide the solver's body and use the original rigged character; frames line up.
Renting a GPU costs money: confirm with the user before starting a pod, and stop it when the job ends.

## Rig and animation checks
When a pose or retarget looks wrong, inspect before changing: print each bone's head, tail and world matrix at the problem frame, list
constraints and drivers, and compare against the rest pose. Fix the cause (wrong rest pose, axis convention, missing key) rather than
counter-rotating bones by hand.

## Done means
A rendered image or video the user has seen, the build script saved beside it, the asset credits listed, and (when the user keeps work in
MIND) a short `mind_remember` note with what was built and where the files are.
