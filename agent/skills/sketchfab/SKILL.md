---
name: sketchfab
description: Find and license-check 3D models. Search and download real models (cars, props, characters) from Sketchfab for Blender or web scenes, refuse NonCommercial ones and keep a CREDIT file.
group: sketchfab
triggers: \b(?:sketchfab|(?:find|get|download|grab) (?:me )?(?:a |an )?(?:real |free |good )?3d (?:model|asset)|(?:glb|gltf|usdz) (?:model|file|of)|real (?:3d )?model of|3d asset for)\b
tools: web_fetch, bash, read_file, write_file
needs: web_fetch
priority: 40
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill sketchfab (Dec 2026)
---
# Sketchfab models

Use when a procedural asset looks weak or the user asks for a real model of a real object. Sketchfab hosts millions of models; many are
downloadable under Creative Commons licenses. The license decides what the user may do with it, so it is checked before anything else.

## Search (no account needed)
`GET https://api.sketchfab.com/v3/search?type=models&q=<query>&downloadable=true&count=24`, add `&max_face_count=600000` to keep
assets light. Use `web_fetch`, or `curl` through `bash`.
For each result show: uid, name, author (`user.username`), face count (`faceCount`), license label, and the viewer link (`viewerUrl`).
Model details: `GET https://api.sketchfab.com/v3/models/<uid>`.

## License check (always, before download)
| License | Public or paid work | Notes |
|---|---|---|
| CC0 Public Domain | yes | no credit required, credit anyway |
| CC Attribution (BY) | yes | credit the author |
| CC BY-SA | yes | credit; derivatives share alike |
| CC BY-ND | yes, unmodified | no edits to the model itself |
| Any NonCommercial (NC) | no | private tests only, and say so |
| Standard / Editorial | read the terms | editorial is not for ads |

Refuse NonCommercial models for anything public or paid unless the user explicitly says it is a private test. Say which license each pick
carries when you present options.

## Download (needs the user's own API token)
1. The user's Sketchfab API token comes from their Sketchfab account settings (Password & API page). Ask them to store it with Daebot's
   secret settings or an environment variable; never print it back, never put it in a file in the project.
2. `GET https://api.sketchfab.com/v3/models/<uid>/download` with the header `Authorization: Token <their token>` returns short-lived URLs
   per format: `glb` (single file, preferred), `gltf` (zip), `usdz`, `source` (the author's original upload).
3. Save into the project's assets folder (for example `assets/<kind>/<name>/model.glb`), unzip archives, and write `CREDIT.txt` beside it:
   `"<model name>" by <author display name> (sketchfab.com/<username>), <license label>, <viewer URL>`.
4. A 401 means the token is wrong or expired: ask the user to copy it again from the settings page.

## Credit
CC-BY and BY-SA need attribution wherever the work is shown: put the CREDIT.txt line in the video description, end card, or page footer.
List every credit in your final message.

## Using the model
- Blender: `bpy.ops.import_scene.gltf(filepath=...)`; most Sketchfab exports sit under a root empty with a Y-up fix and a scale. Parent the
  hierarchy to a new empty, scale to real size and set it on the ground (see the blender skill).
- Web (three.js): load with `GLTFLoader`; compress large files with Draco or meshopt before shipping.
- Keep cars and hero props under about 600k faces for a responsive preview; decimate if needed.
- For brand work, remove third-party badges and wordmarks unless the user owns the brand, and never imply the original maker endorses it.

## Report
The chosen model (name, author, license, face count, link), where it was saved, the credit line, and any license limits on use.
