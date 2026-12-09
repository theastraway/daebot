---
name: floorplan-3d-tour
description: Floor plan to walkable 3D home tour. Turn a 2D floor plan (photo or PDF) into a furnished three.js tour in one HTML file, with time-of-day lighting, shown on the canvas.
group: floorplan-3d-tour
triggers: \b(?:3d (?:home |house |walk-?through )?tour|floor ?plan (?:to|into) (?:a )?3d|blueprint (?:to|into) (?:a )?3d|(?:walk-?through|walkable) (?:from|of) (?:a |the |this |my )?(?:floor ?plan|blueprint)|3d (?:model|render) of (?:this|my|the) (?:floor ?plan|house plan|blueprint))\b
tools: read_document, view_photo, write_file, canvas_show, bash
needs: write_file
priority: 35
output: canvas
license: FSL-1.1-ALv2
source: Astra AI, ported from Claude Code skill floorplan-3d-tour (Dec 2026); prompt sequence adapted from a public social post
---
# Floor plan to 3D tour

Input: a photo or PDF of any floor plan. Output: one self-contained HTML file (three.js from a CDN) that a buyer can walk through on a
laptop or phone. Work in seven stages in the same conversation; each stage returns the FULL updated HTML file and keeps everything the
earlier stages built. Keep the last complete file as the deliverable and show it on the canvas after each stage.

Ask once, up front, for anything you need later: style (modern, Scandinavian, warm luxury), project name, address and price, the user's
name and contact for the share screen, and (for stage 7) the builder or architect to pitch and the price per plan. Leave clearly marked
placeholders for anything the user skips.

## 1. Read the plan (no code yet)
Read the plan with `read_document` or `view_photo`. List every room with its size, every door, window and stair, and the wall height you
will use (default 2.7 m / 9 ft). Point out anything unclear (unlabelled rooms, missing dimensions, scale bar). Then plan the walkthrough:
style and materials per room, lighting, furniture, and the path a buyer walks from the front door. Confirm the reading with the user
before building if anything important is ambiguous.

## 2. Build the home
One HTML file with three.js. Match the plan: walls, doors, windows and room sizes to scale (meters internally). Real-looking floors,
walls and ceilings; furniture that fits each room; soft daylight through the windows. First-person walking with WASD and mouse look
(pointer lock), collision with walls. A one-button top-down "dollhouse" view with the roof off.

## 3. Furnish like a designer
Furnish every room the way a high-end interior designer would for a listing, in the chosen style: rugs, art, plants, lamps, a set dining
table, made beds, kitchen details. Materials should read as real (wood grain, stone counters, soft fabric) using procedural or canvas
textures, no external image files. Add a style switch that shows the same home in three styles with one click.

## 4. Time of day
A slider from morning to sunset to night. Move the sun through the windows as it drags; warm golden light at sunset; at night turn on lamps
and ceiling lights with a soft glow. Soft shadows and a light reflection on floors and glass. Keep it smooth on a normal laptop: limit
shadow-casting lights, cap the pixel ratio at 2, and bake what does not move.

## 5. Guided tour
A Start Tour button: the camera walks slowly from the front door through every room in order, pausing in each with a small label (room
name, size in square feet, one selling point). Soft background music generated in code with the Web Audio API (no sound files) and a mute
button. At the end, rise to the dollhouse view of the whole home.

## 6. Ready for the client
A clean welcome screen with project name, address and price and a Start button; a level switch if there is more than one floor; a contact
button with the user's details. Touch controls on phones (virtual joystick plus drag to look). Then check every room against the floor plan
and fix anything that does not match, and list what you changed.

## 7. Pitch a builder (only if the user wants it)
Write a short, friendly DM (under 70 words) to the builder or architect the user names: one of their plans turned into a walkable 3D tour
buyers can open on their phone, a link, the offer (a tour per plan, the user's price, a delivery time). Then the reply if they say it is
too expensive. Never invent prices or results; use the user's numbers. Do not send anything; hand the text to the user.

## Rules
- Dimensions come from the plan, never invented. Where the plan is unclear, say what you assumed.
- One file, no build step, no external assets except the three.js CDN, so it can be emailed, hosted anywhere or opened offline.
- Test it: open the file (canvas or a local browser) and walk every room before calling it done. Check phone width too.
- Save the file where the user can find it and give its path; if they use MIND, `mind_remember` a short note of the project and file.
